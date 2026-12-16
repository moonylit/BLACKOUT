# BLACKOUT

**Your code has regression tests. Your operational knowledge should too.**

BLACKOUT turns recovery procedures from resolved Jira incidents into human-approved regression tests for Confluence runbooks. Every time a runbook changes, BLACKOUT runs the tests against the new version, flags instructions that were removed or contradicted, shows the incident evidence, and helps the team fix the page.

Built on Atlassian Forge for Codegeist 2026. Runs entirely on Atlassian.

**Status:** the regression engine, manual test authoring and approval, automatic and on-demand runs, Jira incident extraction, one-click remediation tickets, the Rovo agent and the runbook report all work on the development site.

Currency thresholds support INR, USD and EUR only. The evaluator treats $ as USD and does not convert exchange rates. Use an explicit currency code when a symbol could be ambiguous.

| Document | Contents |
| --- | --- |
| [PROJECT.md](PROJECT.md) | Product specification, scope, demo |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Forge modules, data model, regression engine, security |
| [DECISIONS.md](DECISIONS.md) | Decision log |
| [TESTING.md](TESTING.md) | Test strategy and scenario catalog |
| [docs/COMPLIANCE.md](docs/COMPLIANCE.md) | Competition compliance checklist |