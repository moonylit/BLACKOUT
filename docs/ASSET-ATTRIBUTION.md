# Asset attribution

Every image in this README is stored in this repository. No image is loaded from a third-party service. Terms were read on 16 December 2026.

## Original BLACKOUT assets

Created for BLACKOUT. No licence has been chosen for the project, so these assets are covered by the same "all rights reserved" position as the rest of the repository until a licence is added.

| Asset | Files |
|---|---|
| B monogram (existing geometry, unchanged) | `docs/assets/branding/monogram.svg`, `monogram-tile.svg` |
| Wordmark lockup | `docs/assets/branding/wordmark-dark.svg`, `wordmark-light.svg` |
| Hero banner | `docs/assets/branding/hero-dark.svg`, `hero-light.svg` |
| Integration strip and labelled marks | `docs/assets/integrations/*` |
| Regression lifecycle illustration | `docs/assets/graphics/regression-lifecycle-*.svg` |
| Architecture diagram and Mermaid source | `docs/assets/architecture/*`, `docs/architecture.mmd` |
| Technology showcase layout | `docs/assets/technologies/tech-stack-*.svg` (layout only; logos inside are attributed below) |
| Status badges | `docs/assets/badges/*` |
| Screenshot placeholders | `docs/assets/screenshots/*.placeholder.svg` |

All text in the SVG files is converted to outlines so it renders the same everywhere. The outlines come from these fonts, both licensed under the **SIL Open Font License 1.1**, which permits embedding:

- **Inter** and **Inter Display**, © The Inter Project Authors.
- **JetBrains Mono**, © The JetBrains Mono Project Authors.

## Atlassian products: neutral labelled marks, not logos

Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. BLACKOUT is an independent project and is not affiliated with, endorsed by or certified by Atlassian.

**Why no official logos.** Atlassian's [Trademark Guidelines](https://www.atlassian.com/legal/trademark) allow *authorized partners and vendors* to use Atlassian and product logos to show compatibility, unmodified and sourced from an official Atlassian site; other logo uses need Atlassian's written approval. The [brand guidelines for Marketplace partners](https://developer.atlassian.com/platform/marketplace/atlassian-brand-guidelines-for-marketplace-partners/) also say not to use design assets that resemble Atlassian's. It is not established that BLACKOUT's developer is an authorized partner or vendor for this use, and the guidelines do not cover a README by someone who is not one, so the terms are unclear here. The README therefore uses product **names** (which the guidelines allow for identifying Atlassian products, with correct casing) next to original, generic BLACKOUT line icons: a stack for Forge, a ticket for Jira, a page for Confluence and an orbit for Rovo. They are deliberately unlike Atlassian's marks.

If BLACKOUT later becomes an authorized Marketplace partner, official files from Atlassian's logo resources can replace the icons in `docs/assets/integrations/`, unmodified and not combined with the BLACKOUT mark.

## Technology logos

Each logo is the project's own file, stored unmodified in `docs/assets/technologies/logos/` and placed, only resized, on a graphite tile in `tech-stack-*.svg`. They identify the software BLACKOUT is built with and do not imply endorsement.

| Logo | Source | Terms | Notes |
|---|---|---|---|
| TypeScript | `microsoft/TypeScript-Website`, `packages/typescriptlang-org/static/branding/ts-logo-512.svg` (the file behind typescriptlang.org/branding) | [TypeScript branding page](https://www.typescriptlang.org/branding/): the blue mark is offered for posts, articles and general use. Do not use it as your product's logo, modify it, or imply endorsement. TypeScript is a trademark of Microsoft. | Used as supplied |
| Node.js | [nodejs.org/en/about/branding](https://nodejs.org/en/about/branding), `nodejsHex.svg` | [OpenJS Foundation Trademark Policy](https://trademark-policy.openjsf.org/): marks may be used to communicate compatibility, without implying sponsorship, with a trademark notice. | Node.js® is a trademark of the OpenJS Foundation. |
| Vite | `vitejs/vite`, `docs/public/logo.svg` | Repository licensed MIT, © VoidZero Inc. and Vite contributors. No separate logo policy was found. | Used as supplied |
| Vitest | `vitest-dev/vitest`, `docs/public/logo.svg` | Repository licensed MIT, © VoidZero Inc. and Vitest contributors. No separate logo policy was found. | Used as supplied |
| Zod | `colinhacks/zod`, `logo.svg` | Repository licensed MIT, © Colin McDonnell. No separate logo policy was found. | Used as supplied |
| GitHub (for GitHub Actions) | `primer/octicons`, `icons/mark-github-24.svg`, GitHub's own icon set (MIT, © GitHub Inc.) | [GitHub logo guidelines](https://brand.github.com/foundations/logo) permit a GitHub logo to show that a project integrates with GitHub, less prominently than your own mark, unmodified. | Shown in white, GitHub's light-on-dark variant. GitHub has no separate Actions logo, so the tile is labelled "GitHub Actions". |
| React | Not used | [Meta Open Source Trademark Policy](https://opensource.fb.com/legal/trademark): the name may be used to identify the software, but not the logo, without written permission. | Neutral BLACKOUT `</>` icon labelled "React" |
| Atlassian Forge | Not used | See the Atlassian section above. | Neutral BLACKOUT icon labelled "Forge" |

The full MIT licence texts and copyright notices for the Vite, Vitest, Zod and Octicons files are in [`assets/technologies/logos/THIRD-PARTY-NOTICES.md`](assets/technologies/logos/THIRD-PARTY-NOTICES.md).

## Other content

- The payments incidents, runbook, page versions and test results in the illustrations are **fictional demonstration data**.
- No application screenshots are included yet. Every screenshot position is a clearly labelled placeholder until genuine captures replace it (see `SCREENSHOT-GUIDE.md`).
- The README, visual assets and this package were prepared with AI assistance and reviewed against the project's documentation.
