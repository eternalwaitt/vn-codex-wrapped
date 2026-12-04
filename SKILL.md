---
name: vn-codex-wrapped
description: Use when someone says "codex wrapped", "$vn-codex-wrapped", "my Codex Wrapped", "my year with Codex", or asks for a year-in-review recap of how they used Codex. Reads the local Codex session history on this computer (sessions, prompts, models, tokens, skills, tools, projects, hours) and builds a Wrapped-style story page with music, a guessing game, a Codex personality, and a shareable 1080x1920 summary card, presented by Viral Nation. Runs fully offline; nothing is uploaded.
---

# Codex Wrapped

One command turns a person's Codex history into a year-in-review story: up to 20 full-screen slides with a soundtrack, then a share card they can save and post. Everything runs on their computer after Node.js and this skill are installed. No API key or packages are needed; generation is offline.

## Run it

1. Check Node is there (use current Node.js LTS; compressed logs require Zstandard support, available in 22.15+ on the 22.x line and in 24+):

   ```bash
   node --version
   ```

   If Node is missing, tell them to install Node LTS from nodejs.org and reopen the terminal. The scanner also checks Zstandard support at startup and explains how to update an incompatible version.

2. Build the Wrapped. Pass any arguments they gave (`--year`, `--name`, `--codex-home`). The script prints progress to stderr and the finished page path to stdout, then opens the page in their browser.

   ```bash
   node "<this skill folder>/scripts/codex-wrapped.mjs"
   ```

   - Big histories take a few minutes (about 3 minutes for 16 GB). Tell them it's scanning.
   - `--no-open` skips opening the browser. `--out <dir>` changes where files go (default `~/codex-wrapped/`).
   - `--year 2025` builds an earlier year if their history reaches back that far.
   - `--codex-home <dir>` reads a different Codex folder; repeat it to combine several (for example a copy from another computer). Default: `$CODEX_HOME`, else `~/.codex`.
   - If it exits saying there's no history, say no supported local sessions were found for that year. Check the selected Codex home and year; don't infer that they haven't used Codex.

3. Opening the generated HTML in the browser is part of completing the task. Run without `--no-open` unless the user explicitly requests generation only. Wait for the browser-opening command to finish. If the scanner reports an unconfirmed launch, use the available local browser-opening tool or the platform's open command to open the exact HTML path it printed. Give a clickable link to that HTML file in the final reply, not just its folder. Do not claim the page is visibly open without observing it; distinguish an accepted launch request from a verified browser page.

4. Keep the report's contents private by default. Do not read or summarize the generated HTML or JSON unless the user asks for that. The command already reports whether the history is partial; convey that limitation when relevant without inspecting the report. Tell them to turn on sound and tap through.

## Privacy

- The scan reads only `sessions/` and `archived_sessions/` under the Codex folder, read-only, and writes only to the output folder.
- The scripts load no network modules, and the page carries a Content-Security-Policy that blocks every network request. `node scripts/privacy-check.mjs` verifies both.
- The page and JSON show the first prompt of the year and project folder names. The share card excludes both, but includes history-derived skill and model names. Ask them to review the card before posting.
- Never upload, paste, or send the generated page or JSON anywhere on their behalf.

## Controls

Tap the right side to go forward, the left side to go back, press and hold to pause. Arrow keys, space, `p` (pause), and `m` (mute) work on desktop. `?mute=1` on the URL starts muted. `?demo=1` shows sample data.
