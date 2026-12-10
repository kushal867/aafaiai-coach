# Security policy

aafaiai coach reads local AI agent session logs, which can contain code, prompts, and secrets. We take reports seriously.

## Reporting a problem

**Please do not open a public issue.** Report privately through GitHub:
[Report a vulnerability](https://github.com/kushal867/aafaiai-coach/security/advisories/new)

Include what you found, how to reproduce it, and the version (`npx aafaiai-coach --version`). We aim to reply within 7 days.

## Supported versions

Only the latest release receives security fixes.

## What counts

For example:
- Session data sent anywhere off the user's computer
- The HTML report running scripts or loading content it shouldn't
- Report or suggestion files written with permissions other users can read
- Crafted log files that make the tool run commands or write outside the chosen output file
