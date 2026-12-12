---
name: aafaiai-coach
description: Finds where Claude Code and Codex sessions waste tokens and money by analyzing the local session logs (cost per project and session, context size per request, files read again and again, commands that keep failing, loops, why the last session went wrong), then drafts CLAUDE.md or AGENTS.md rules that fix the causes. Use when the user asks about agent cost, token usage or spend, why sessions are expensive or slow, an agent repeating mistakes, or improving CLAUDE.md or AGENTS.md. Runs 100% locally; nothing is uploaded.
license: MIT
---

# aafaiai coach

Analyze the user's local Claude Code and Codex session logs with the open-source [aafaiai coach](https://github.com/kushal867/aafaiai-coach) CLI, explain where tokens and money went, and fix the causes in the project's agent instructions.

Requires Node.js 18 or newer. Claude Code logs are read from `~/.claude/projects`; Codex logs from `~/.codex/sessions`.

## Privacy rules

Session logs can contain code, prompts, file paths and secrets.

- Never upload, paste or send log contents or report files anywhere. Everything stays on this machine.
- Write report files to a temporary folder, not into the user's project, so they are never committed.
- Show the user aggregated numbers, not raw log lines.

## Workflow

### 1. Run the analysis

Pick the scope from the user's request:
- This project only (default when working inside a project): `--project "<absolute project path>"`
- Everything: leave out `--project`
- Time window: `--days 7`, `--days 30` (default) or `--days 0` for all time. Add `--compare` to compare with the previous period of the same length.

Write JSON to a temporary file, then summarize it with the bundled script. Do not read the raw JSON: it can be several megabytes.

```bash
REPORT="$(mktemp -d)/aafaiai-report.json"
npx -y aafaiai-coach --json --days 30 --project "$PWD" > "$REPORT"
node "<this skill's folder>/scripts/summarize.mjs" "$REPORT"
```

The first run downloads the tool and can take up to a minute.

### 2. Report the findings

Lead with the biggest number, then the cause. Keep it short:
- Total recorded cost and the most expensive sessions
- The main cost driver (see "Reading the numbers")
- Repeated failures, re-read files and loops, with counts

### 3. Explain the causes

| Signal | What it means | Fix |
|---|---|---|
| Avg context above ~150k tokens per request | The whole, growing context is re-sent on every request. Usually the biggest cost driver. | Split big jobs into smaller sessions, use `/compact`, start fresh sessions per task |
| Session with 1,000+ requests | Same as above, at scale | Same as above |
| Same command failing 2+ times | The agent doesn't know the right command | Document the working build, test and run commands |
| Same file re-read many times | The agent keeps rediscovering what the file holds | Describe key files in CLAUDE.md / AGENTS.md |
| Same exact call 3+ times in a row | The agent is stuck in a loop | A rule to change approach after the same result twice |
| Many denied tool calls | The agent keeps trying things the user doesn't allow | Document the boundaries, or add deny rules |
| Cache hit rate below 50% | Many short sessions with little reuse | Fewer, longer sessions on one task |

Costs are what Claude Code recorded, which can differ from the bill. Codex logs have no cost, so Codex sessions show tokens only; say so instead of estimating.

### 4. Draft the fixes

Generate suggestions into a temporary file:

```bash
SUGGEST="$(mktemp -d)/aafaiai-suggestions.md"
npx -y aafaiai-coach --days 30 --project "$PWD" --suggest "$SUGGEST" > /dev/null
```

Read the file. It has one block per project, marked for `CLAUDE.md` (Claude Code) or `AGENTS.md` (Codex), with `TODO` lines. Then:

1. Fill in each TODO by checking the project: find the real test or build command in `package.json`, `Makefile`, `pyproject.toml` or similar; open a re-read file and write one line on what it holds.
2. Remove suggestions that no longer apply (deleted files, commands that now work).
3. Show the user the exact lines you plan to add and ask before editing `CLAUDE.md` or `AGENTS.md`. Add to the existing file; never overwrite it.

### 5. Optional: visual report

For a browsable report, write the HTML report to a temporary folder and tell the user the path:

```bash
npx -y aafaiai-coach --html "$(mktemp -d)/aafaiai-report.html" --days 30
```

### 6. "Why did my last session go wrong?"

When the user asks about one recent session rather than overall spend, run:

```bash
npx -y aafaiai-coach --last --json
```

It returns the command the most recent finished session kept retrying with the same error (`finding.command`, `finding.failures` of `finding.runs`, `finding.error`) and a `finding.suggestion` for CLAUDE.md / AGENTS.md. Inside Claude Code it skips the session you are running in. `finding: null` means nothing repeated: say so plainly.

### 7. Prevent it next time (offer, don't install)

If the findings show repeated failing commands or very large contexts, you may **offer** these, and install one only after the user says yes, because each changes their Claude Code settings (backed up first, removable with the matching `--uninstall-…`):

- `--install-loopguard`: tells the agent to stop after the same command fails 3 times with the same error.
- `--install-statusline`: live context size and cost; turns red with a `/compact` hint.
- `--start "<task>"`: for next time, in a terminal: opens Claude Code or Codex with a model that fits the task. Don't run it yourself, it opens an interactive session. It changes no settings.
- `--install-alarm`: a sound and notification when Claude Code or Codex finishes.

## Options

| Option | Purpose |
|---|---|
| `--days <n>` | Activity from the last n days (default 30, `0` = all time) |
| `--compare` | Compare with the previous period of equal length |
| `--project <text>` | Only projects whose path contains the text |
| `--agent claude\|codex\|all` | Which agent's logs to read (default all) |
| `--json` | Machine-readable output for this skill |
| `--suggest [file]` | Write CLAUDE.md / AGENTS.md suggestions |
| `--html [file]` | Write an offline HTML report |
| `--last` | Diagnose the most recent finished session |
| `--start "<task>"` | Open the agent with a model that fits the task (add `--dry-run` to only show the choice) |

## Troubleshooting

- **"No sessions match these filters"**: widen the window (`--days 0`) or drop `--project`.
- **"no log folders found"**: the user has no Claude Code or Codex sessions on this machine yet.
- **Cost shows "unknown"**: the logs have no recorded cost (all Codex sessions, some older Claude Code sessions). Use the token counts instead.
