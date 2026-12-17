# Codegeist 2026 compliance checklist

Last checked: 2026-12-13. Source: the official rules at https://codegeist2026.devpost.com/rules, verified by the owner on 2026-12-13 (sections cited). Platform facts come from Forge documentation.

## Dates
| Item | Value | Status |
| --- | --- | --- |
| Submission deadline | 22 Dec 2026, 12:00 PM PST = **23 Dec 2026, 01:30 IST** | Verified |
| Internal deadline | 21 Dec 2026 | Set by owner |

## Eligibility and entry (§3–4)
| Item | Status |
| --- | --- |
| Solo entrant eligible | Verified |
| Forge app integrating Atlassian products | Verified; BLACKOUT is a Forge app for Confluence and Jira (D-001, D-002) |
| No public GitHub repository required | Verified; repository stays private |
| No explicit prohibition on AI coding assistants | Verified. Organiser clarification still advisable (owner action) |
| Originality, ownership and licensing rules apply | Applies; see "Before submitting" |

## Category and prizes (§8)
| Item | Status |
| --- | --- |
| Category: Software Teams; $15,000 first place | Verified |
| Best Agents bonus, $1,500; a `rovo:agent` module qualifies | Verified; planned (ARCHITECTURE §8) |
| One grand prize and one bonus can be combined | Verified |

## Judging (§6)
Five equally weighted criteria; technical implementation is the first tie-breaker. Mapped in PROJECT.md §8.

## Submission requirements (§3–4)
| Item | Plan | Status |
| --- | --- | --- |
| Working installation link | Production deploy, distribution set to **Sharing** (Forge docs) | Production 3.0.0 sharing enabled. [Installation guide](https://gist.github.com/moonylit/7f823358e53b4dabde00aecbb8451fb1) verified to site selection. |
| Configuration instructions for judges | Install, connect Jira, run demo setup in a dedicated project and space | [Public judge walkthrough](https://gist.github.com/moonylit/7f823358e53b4dabde00aecbb8451fb1) |
| Demo video, public on YouTube, under 5 minutes | Ten-step live demo | Planned (Z2) |

## Platform and cost
| Item | Status |
| --- | --- |
| Shared installation ID across Confluence (required) and Jira (optional) | Verified in docs and on the development site (ARCHITECTURE §13, F1) |
| No payment method needed within free thresholds | Verified (developer-space billing docs); stay within them (D-016) |
| No Forge LLM or other paid capability | D-006, D-016 |
| Runs on Atlassian (no egress) | Eligible: `forge eligibility` passes for production and development (ARCHITECTURE §13, F8) |
| Rovo agent follows Atlassian Acceptable Use Policy | Agent rules in ARCHITECTURE §8 |

## Before submitting
- ☐ Install link tested from an account that is not an app contributor.
- ☐ Configuration instructions tested on a clean site.
- ☐ Video public on YouTube and under 5 minutes.
- ☐ Third-party licences recorded (Atlaskit, npm dependencies) and compatible with submission.
- ☐ All submitted work is original or properly licensed; AI-tool use disclosed if the organisers require it.
- ☐ Claims in the video and write-up match what the app does.
