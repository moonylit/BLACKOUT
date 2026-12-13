# BLACKOUT — Claude Code instructions

@AGENTS.md

## GitHub presentation
The "GitHub presentation" rules in AGENTS.md are permanent and apply to every commit, branch and PR you create or edit.

## Claude Code specifics
- Forge skills are installed locally (`.claude/skills/`, not committed). Use `forge-app-builder` for build work, `forge-debugger` for errors, `forge-security-review` and `forge-app-review` before milestone PRs.
- Prefix Forge CLI commands run for a skill with `ATL_FORGE_ATTRIBUTION_SKILL_NAME=<skill>` as that skill instructs.

## Usage report
At the end of every task, run `node tools/usage/report.mjs` and include its output.
Show unavailable metrics as unavailable; never estimate them.
Warn at 70% context, 85% context (consider compaction), 80% of a usage limit, and when paid usage may be required.
