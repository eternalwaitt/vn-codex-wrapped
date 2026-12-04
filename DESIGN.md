# Codex Wrapped visual system

The subject is the teammate's year with OpenAI Codex. Viral Nation is the secondary presenter. Preserve the existing story, audio, controls, and local-only generation.

Use black, white, and neutral grays for the story and PNG. This is an OpenAI-first visual treatment informed by the [public OpenAI design guidance](https://openai.com/brand/), not an official partnership lockup or an assertion of brand approval. Reference the product as OpenAI Codex; keep the internal-project disclaimer.

| Token | Value | Use |
| --- | --- | --- |
| White | `#FFFFFF` | Primary light surface and reversed text |
| Black | `#000000` | Primary text and dark theme |
| Paper | `#F5F5F5` | Secondary light surface |
| Charcoal | `#212121` | Secondary dark surface |
| Stage surround | `#171717` | Story surround and summary surface |
| Neutral detail | `#BDBDBD`, `#CCCCCC`, `#D4D4D4`, `#D9D9D9`, `#E0E0E0`, `#E8E8E8` | Charts, muted decoration, and panels |
| Typeface | Inter Variable, 100–900 | Story, controls, charts, and canvas export |

OpenAI Sans was not available as a font kit with redistribution permission. Use the bundled, openly licensed Inter consistently rather than substituting different operating-system fonts. Inter is not OpenAI Sans. Its source is the [Inter project](https://github.com/rsms/inter), specifically `docs/font-files/InterVariable.woff2`; its license is preserved in `assets/fonts/LICENSE-Inter.txt`. The generated HTML embeds the font as a data URL and the canvas waits for it to load.

Lead the cover with “Your [year] with OpenAI Codex.” Keep “Presented by Viral Nation” near the bottom. Preserve the existing white and ink SVG lockups without recoloring or distortion. The repository does not contain their original brand-kit provenance, so they are existing supplied assets, not newly certified official artwork. The SVGs remain subject to Viral Nation's trademark rights.

PNG exports are 1080×1920. The primary OpenAI Codex subject appears at the top; the Viral Nation logo is a small footer credit, 32 pixels tall. The four export themes are light, paper, dark, and charcoal, each with a contrasting personality panel. Do not reintroduce the previous multicolor treatment or third-party recap-service references.

Verify the embedded font, mobile and desktop hierarchy, all four PNG downloads, and audio controls with the browser suite. Keep the font license and original software copyright notices in the repository.

The token-placement slide uses total recorded Codex tokens across the report year, divided by active days with token data. It identifies the Jellyfish engineering cohort and the five-day workweek assumption used to fit a daily benchmark from weekly figures. The PNG shows only “Estimated placement” and the modeled percentage to one decimal place in the lower-right corner. The source and calculation remain bundled locally.
