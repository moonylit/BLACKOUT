# Codegeist 2026 compliance checklist

Last checked: 2026-12-13.

**Verification status.** The official Devpost pages (`codegeist2026.devpost.com`, `/rules`, `/resources`) refuse automated access (HTTP 403), so nothing below is verified against the official rules yet. Facts come from the Atlassian Developer Community announcement (an official Atlassian source) and third-party listings, as marked. **Owner action:** paste the rules page text, or confirm each "Unverified" row by hand.

Sources:
- [A] Atlassian Developer Community, "Codegeist 2026 is officially open", 2026-10-28 (official Atlassian post, not the rules).
- [C] hack123 listing; [D] hackathonfinder listing; [B] a competitor's GitHub README. Third-party, not authoritative.
- [F] Forge documentation via Forge MCP (authoritative for platform facts).

## Dates
| Item | Value | Source | Status |
| --- | --- | --- | --- |
| Submission deadline | 22 Dec 2026, 12:00 PM PT = **23 Dec 2026, 01:30 IST** | [A], [C] | Unverified ([D] shows a different time) |
| Internal deadline | 21 Dec 2026 | Owner | Set |
| Submission period start | 27 Oct 2026 | [C] | Unverified |
| Winners announced | ~15 Feb 2027 | [C] | Unverified |

## Eligibility
| Item | Value | Source | Status |
| --- | --- | --- | --- |
| Solo entries allowed | Yes | [A] | Unverified against rules |
| Residents of India eligible | Not listed as excluded | [C] | Unverified |
| Project created during submission period | Repository created 2026-12-13 | git history | Rule wording unverified |
| Built on Forge | Yes (D-002) | [C] | Unverified wording |

## Category and prizes
| Item | Value | Source | Status |
| --- | --- | --- | --- |
| Track | Software teams | [A] | Exact category name unverified |
| Bonus target | Best Rovo Agent, $1,500 | [A] | Eligibility criteria unverified |
| Bonus limit | One bonus per submission | Search summary | Unverified |
| Grand prize | $15,000 / $8,000 / $5,000 per track | [C] | Unverified |

## Judging criteria
Technical implementation, design, impact, creativity/innovation, presentation, reportedly 20% each [C]. Unverified; PROJECT.md §8 maps them.

## Submission requirements
| Item | Value | Status |
| --- | --- | --- |
| Demo video | ≤ 5 minutes, YouTube [C] | Unverified |
| Installation link | Required [C]; Forge distribution status must be **Sharing** [F] | Unverified (rule); verified (platform) |
| Repository access for judges | Unknown; repo is private | **Unverified — may require sharing with judges** |
| Testing instructions / test site | Unknown | Unverified |
| AI coding tool rules | Unknown | Unverified |
| Third-party code and licences | Unknown | Unverified |

## Platform compliance (verified, [F])
| Item | Status |
| --- | --- |
| Forge app, Node 24 runtime | Planned |
| No egress; `forge eligibility` "Runs on Atlassian" | Planned (F8) |
| Rovo agent via `rovo:agent` + `action` | Planned (F6) |
| Atlassian Acceptable Use Policy for Rovo agents | Agent prompt follows ARCHITECTURE §8 |
| Forge free allowance; no paid services without approval | D-006; F9 |

## Before submitting
- ☐ All "Unverified" rows confirmed against the official rules.
- ☐ Production deploy; distribution set to Sharing; install link tested from another account.
- ☐ Video recorded and within the limit.
- ☐ Repository access granted as the rules require.
- ☐ Devpost text, testing instructions and demo credentials (if required) prepared.
- ☐ Claims in video and text match what the app does.
