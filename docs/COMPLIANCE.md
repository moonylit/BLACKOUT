# Codegeist 2026 compliance checklist

Last checked: 2026-12-22. Source: the official rules at https://codegeist2026.devpost.com/rules, verified by the owner on 2026-12-13 (sections cited). Platform facts come from Forge documentation.

## Dates
| Item | Value | Status |
| --- | --- | --- |
| Submission deadline | 22 Dec 2026, 12:00 PM PST = **23 Dec 2026, 01:30 IST** | Verified |

## Eligibility and entry (§3–4)
| Item | Status |
| --- | --- |
| Solo entrant eligible | Verified |
| Forge app integrating Atlassian products | Verified; BLACKOUT is a Forge app for Confluence and Jira (D-001, D-002) |
| No public GitHub repository required | Verified; not required. The repository is public on GitHub |
| No explicit prohibition on AI coding assistants | Verified. AI-tool use is disclosed in the README |
| Originality, ownership and licensing rules apply | Applies; see "Before submitting" |

## Category and prizes (§8)
| Item | Status |
| --- | --- |
| Category: Software Teams; $15,000 first place | Verified |
| Best Agents bonus, $1,500; a `rovo:agent` module qualifies | Verified; the BLACKOUT agent with four actions is built and deployed (ARCHITECTURE §8) |
| One grand prize and one bonus can be combined | Verified |

## Judging (§6)
Five equally weighted criteria; technical implementation is the first tie-breaker. Mapped in PROJECT.md §8.

## Submission requirements (§3–4)
| Item | Plan | Status |
| --- | --- | --- |
| Working installation link | Production deploy, distribution set to **Sharing** (Forge docs) | Production 3.1.0 sharing enabled. [Installation guide](JUDGE-WALKTHROUGH.md) verified to site selection. |
| Configuration instructions for judges | Install with Jira ticked as well as Confluence (Jira is unticked by default), then follow the walkthrough in a test project and space | [Public judge walkthrough](JUDGE-WALKTHROUGH.md) |
| Demo video, public on YouTube, under 5 minutes | Live demo of the walkthrough | [Public on YouTube](https://youtu.be/lEqKfrtLyew), 3:59 |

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
- ☑ Video public on YouTube and under 5 minutes (3:59).
- ☑ Image and logo sources and terms recorded in [ASSET-ATTRIBUTION.md](ASSET-ATTRIBUTION.md).
- ☐ npm dependency licences (Atlaskit and others) listed and checked for compatibility.
- ☑ AI-tool use disclosed in the README.
- ☐ Owner confirms that all submitted work is original or properly licensed.
- ☐ Claims in the video and write-up match what the app does.
