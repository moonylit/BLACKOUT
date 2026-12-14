# BLACKOUT

**Your code has regression tests. Your operational knowledge should too.**

BLACKOUT turns recovery procedures from resolved Jira incidents into human-approved regression tests for Confluence runbooks. Every time a runbook changes, BLACKOUT runs the tests against the new version, flags instructions that were removed or contradicted, shows the incident evidence, and helps the team fix the page.

Built on Atlassian Forge for Codegeist 2026. Runs entirely on Atlassian.

**Status:** regression engine, manual test authoring and approval, and automatic and on-demand runs work on the development site. Jira incident extraction is next.

| Document | Contents |
| --- | --- |
| [PROJECT.md](PROJECT.md) | Product specification, scope, demo |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Forge modules, data model, regression engine, security |
| [DECISIONS.md](DECISIONS.md) | Decision log |
| [TASKS.md](TASKS.md) | Backlog and acceptance criteria |
| [TESTING.md](TESTING.md) | Test strategy and scenario catalog |
| [docs/COMPLIANCE.md](docs/COMPLIANCE.md) | Competition compliance checklist |
| [docs/HANDOVER.md](docs/HANDOVER.md) | Current state, environment, open items |