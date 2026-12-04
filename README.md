# Codex Wrapped

Your year with OpenAI Codex, brought together in one story. Ask Codex for `$vn-codex-wrapped`, and it turns the Codex history already on your computer into a story: your hours, top model, most-used skills, your biggest day, the receipts, and your Codex personality, with its own music and a share card at the end.

Presented by Viral Nation, for the team. An unofficial fan project, not affiliated with or endorsed by OpenAI.

## Privacy first

Everything runs on your computer. Nothing is uploaded, and nothing is fetched.

- **The scanner is read-only and offline.** It reads your Codex session logs (`~/.codex/sessions` and `~/.codex/archived_sessions`, or `$CODEX_HOME`) and writes two files to `~/codex-wrapped/`. It loads no network modules and makes no network calls.
- **The page is locked to local content.** The generated HTML is one self-contained file. The Inter font and Viral Nation logo are embedded, and the music is generated live in the browser. A Content-Security-Policy (`default-src 'none'; connect-src 'none'`) blocks the page from loading or sending anything, even if someone edits it.
- **The check is automated.** `node scripts/privacy-check.mjs` fails if any script imports a network module, any code calls `fetch`/`XMLHttpRequest`/`WebSocket`/`sendBeacon`, the page references a remote URL, or the lockdown policy is missing. CI runs it on every push.
- **The share card is safe to post.** The full page shows your first prompt of the year and your project folder names. The share card leaves both out.

## What you'll get

Up to 20 full-screen slides you tap through like a story, with a soundtrack that builds as the reveals get bigger. It covers your first prompt, the days you showed up, hours with Codex (after a guessing game), words written, your top model, top projects, skills on repeat, Codex's toolbox, your genres, languages, your Codex clock, your biggest day, the receipts, and your Codex personality.

At the end you get a 1080x1920 share card in four neutral themes: light, paper, dark, and charcoal.

## Get started on Windows, Mac, or Linux

You need local [Codex](https://developers.openai.com/codex) history, [Node.js LTS](https://nodejs.org), and a current browser. There are no packages to install and no API key to enter. Git is optional.

1. Install Node.js LTS if you don't already have it, then reopen your terminal.
2. [Download the ZIP](https://github.com/eternalwaitt/vn-codex-wrapped/archive/refs/heads/main.zip) and extract it.
3. Open a terminal in the extracted `vn-codex-wrapped-main` folder and run:

   ```sh
   node scripts/codex-wrapped.mjs
   ```

On **Windows**, open the extracted folder in File Explorer, right-click an empty area, and choose **Open in Terminal**. On **Mac**, open Terminal, type `cd `, drag the extracted folder into the window, and press Return. On **Linux**, use your file manager's **Open in Terminal** option or `cd` into the extracted folder.

Your recap opens in your default browser after generation. The command waits for the browser launcher to return; if it fails or times out, it prints the exact HTML path to open manually. On Windows it prefers your registered web browser even if HTML files are associated with an editor. Turn on the sound, tap through, then save your share card. The HTML and JSON are saved in the `codex-wrapped` folder inside your user home folder. Keep the full HTML and JSON private: they include your first prompt and project names. Review the card before sharing it; skill and model names also come from your history.

To personalize the card or choose another year:

```sh
node scripts/codex-wrapped.mjs --name "Alex" --year 2026
```

Use `--help` for all options. The scanner supports plain and compressed logs with current `item_completed` events and older `user_message` / `agent_message` events. It reads `$CODEX_HOME` when set, otherwise `~/.codex`. A ChatGPT-only account or a new Codex installation without local history has nothing to recap yet.

## Optional: run it as a Codex skill

Copy the extracted project folder to `<your Codex home>/skills/vn-codex-wrapped`. Codex home means `$CODEX_HOME` if you set it, otherwise `.codex` inside your user home folder. Reopen Codex after installing the skill, then ask for `$vn-codex-wrapped`.

If you already use Git, you can install it directly. Mac or Linux:

```bash
git clone https://github.com/eternalwaitt/vn-codex-wrapped "${CODEX_HOME:-$HOME/.codex}/skills/vn-codex-wrapped"
```

Windows (PowerShell):

```powershell
$codexDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
git clone https://github.com/eternalwaitt/vn-codex-wrapped (Join-Path $codexDir 'skills/vn-codex-wrapped')
```

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `node` is not recognized or command not found | Install Node.js LTS and reopen the terminal. |
| Node.js cannot read compressed history | Update to Node.js LTS. The scanner checks for Zstandard support before reading files. Tested versions are listed below. |
| Cannot find `scripts/codex-wrapped.mjs` | Extract the ZIP first, then open the terminal in the folder containing `README.md`. |
| No Codex folder or no sessions found | Use `--codex-home "path to your Codex home"`, or try `--year 2025` for earlier history. Only history stored on this computer is available. |
| The browser doesn't open | Open the printed HTML path manually, or run with `--no-open`. |
| The page says its data could not be loaded | Generate the recap again. Invalid data never silently substitutes demo statistics. |

For sample statistics only, open `assets/template.html?demo=1` in a browser. Sample mode must be requested explicitly.

## Use Codex on two computers?

Each computer keeps its own history. To combine them, copy the other computer's `sessions` and `archived_sessions` folders (from its `~/.codex`) into a folder on this one, then add it:

```bash
node scripts/codex-wrapped.mjs --codex-home ~/.codex --codex-home ~/codex-from-laptop
```

Sessions that appear in both are counted once.

## How the numbers work

- **Hours** are wall-clock time with Codex working or being prompted, with gaps over 10 minutes cut. Parallel sessions count once. The "Codex itself logged X hours" line shows the summed agent time.
- **Prompts** are the messages you typed. Subagent threads count toward tokens and tools, not prompts or hours, and forked threads don't double-count their parent's history.
- **Tokens** come from Codex's own usage records. There's no dollar-value slide, because there's no local price list for Codex's models.
- **Skills** count once per session in which Codex opened that skill's `SKILL.md`.
- **Commits** count `git commit` commands Codex ran.

## Estimated usage percentage

The estimate compares your median timed active day with the organizational-user chart in [OpenAI's June 2026 Codex study, Figure 10(b)](https://arxiv.org/html/2606.26959v1#S5.SS2). This historical comparison is not a live global ranking or a productivity score.

The bundled bands use conservative upward rounding of approximate chart readings: 0.5, 1.2, 2.5, 4.5, and 13 hours for estimated top 50%, 25%, 10%, 5%, and 1%. There is no extrapolation beyond top 1%.

Local completed interactive-turn timings are a proxy for the study's server-side measure. Parallel threads add up; gaps longer than 30 minutes are removed; UTC turn-start dates group the totals. An estimate requires 7 timed days and timing coverage for 80% of non-batch recorded prompts. Known batch sessions and subagents are excluded, and unknown session provenance is not assumed interactive. Missing, deleted, or unsupported history can prevent an estimate. Below the first band, no percentage is claimed.

All reference values ship with the project. Calculation is offline: no benchmark fetches, telemetry, submissions, user-data collection endpoints, or uploads.

## Files

- `scripts/codex-wrapped.mjs`: finds the session logs, runs the scan on worker threads, computes the stats, writes the JSON and the page.
- `scripts/codex-worker.mjs`: reads Codex session logs (plain or `.zst`): prompts, replies, models, tokens, commands, file changes, MCP calls, web searches, subagents, skills, active time.
- `scripts/common.mjs`, `scripts/langs.mjs`: shared scoring rules (genres, receipts, word counts) and the file-extension language map.
- `scripts/privacy-check.mjs`: the offline guarantee, as a test.
- `assets/template.html`: the story player, music engine, and share card. The data and logos are inlined into it.
- `assets/vn-*.svg`: Viral Nation logos for the "Presented by" credit.

## Compatibility checks

GitHub Actions runs the privacy check and end-to-end generation tests on Windows, macOS, and Linux with Node 22.15.0, 24, and 26. The tests use synthetic history, including compressed files, older events, paths with spaces, copied backups, and prompt text containing HTML and shell characters. Run them locally with:

```sh
node scripts/privacy-check.mjs
node --test tests/wrapped.test.mjs tests/open-report.test.mjs tests/usage-benchmark.test.mjs
```

Browser tests also run in Chromium on Windows, Firefox on Linux, and WebKit on macOS. They open a generated HTML file directly, measure audio samples, exercise mute and pause, and download all four 1080×1920 PNG themes. They also check unavailable audio, rapid theme changes, export recovery, and Share's download fallback.

For development only, install the test tools and browsers, then run:

```sh
npm ci
npx playwright install chromium firefox webkit
npm run test:browser
```

On Linux, use `npx playwright install --with-deps chromium firefox webkit` if browser system libraries are missing. Playwright's Windows WebKit build has no Web Audio API; WebKit audio checks run on macOS instead. These are automated engine checks, not a claim of testing physical speakers or every Safari version. Running your own recap still needs no npm install.

## License

MIT, see [LICENSE](LICENSE). The bundled Inter font has its own [SIL Open Font License](assets/fonts/LICENSE-Inter.txt). The Viral Nation name and logos in `assets/` are trademarks of Viral Nation and aren't covered by the software license. ChatGPT, Codex and OpenAI are trademarks of OpenAI. This project is not affiliated with or endorsed by OpenAI.

The visual treatment puts OpenAI Codex first, with Viral Nation as the secondary presenter. It uses an embedded Inter font for consistent offline rendering; Inter is an openly licensed substitute, not OpenAI Sans. See [DESIGN.md](DESIGN.md) for the palette, hierarchy, and asset sources. This is an internal recap design, not a claim of official brand approval.
