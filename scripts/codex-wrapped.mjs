#!/usr/bin/env node
// Codex Wrapped: reads your local Codex session history and builds a
// Wrapped-style story page. Everything stays on this computer: no network calls.
//
//   node codex-wrapped.mjs [--year 2026] [--name Alex] [--codex-home <dir>]... [--out <dir>] [--no-open]
//
// --codex-home can repeat (for example a copy of another computer's ~/.codex).
// Without it, $CODEX_HOME or ~/.codex is read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import zlib from 'node:zlib';
import { openReport } from './open-report.mjs';
import { estimateUsage } from './usage-benchmark.mjs';
import { estimateTokenPlacement } from './token-placement.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// ---------- args ----------
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Codex Wrapped — presented by Viral Nation

Run: node scripts/codex-wrapped.mjs [options]

  --year <year>         Year to recap (default: this year)
  --name <name>         Name on your recap
  --codex-home <dir>    Codex history folder; repeat to combine computers
  --out <dir>           Output folder (default: ~/codex-wrapped)
  --no-open             Save without opening the browser
  --help                Show these instructions

Requires Node.js with Zstandard support (22.15+ on the 22.x line, or 24+).
Your history stays on this computer. No API key or packages to install.`);
  process.exit(0);
}
if (typeof zlib.createZstdDecompress !== 'function') {
  console.error('Please install the current Node.js LTS from https://nodejs.org, reopen your terminal, and try again. This Node.js version cannot read compressed Codex history.');
  process.exit(1);
}
const valueFlags = new Set(['--year', '--name', '--codex-home', '--out']);
for (let i = 0; i < argv.length; i++) {
  if (valueFlags.has(argv[i])) {
    if (!argv[i + 1] || argv[i + 1].startsWith('--')) {
      console.error(`${argv[i]} needs a value. Use --help for examples.`);
      process.exit(1);
    }
    i++;
  } else if (argv[i] !== '--no-open') {
    console.error(`Unknown option: ${argv[i]}. Use --help for examples.`);
    process.exit(1);
  }
}
const arg = (name, def) => { const i = argv.lastIndexOf('--' + name); return i === -1 ? def : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const argAll = name => argv.flatMap((a, i) => (a === '--' + name && argv[i + 1] && !argv[i + 1].startsWith('--') ? [argv[i + 1]] : []));
const YEAR = Number(arg('year', new Date().getFullYear()));
if (!Number.isInteger(YEAR) || YEAR < 2000 || YEAR > 9999) {
  console.error('Please pass a four-digit year, for example --year 2026.');
  process.exit(1);
}
const OPEN = !argv.includes('--no-open');
const OUT_DIR = path.resolve(String(arg('out', path.join(os.homedir(), 'codex-wrapped'))));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const expandHome = d => String(d).replace(/^~(?=$|[\\/])/, os.homedir());
const uniqDirs = list => [...new Map(list.filter(Boolean).map(d => {
  const resolved = path.resolve(expandHome(d));
  return [process.platform === 'win32' ? resolved.toLowerCase() : resolved, resolved];
})).values()];
const given = argAll('codex-home');
const CODEX_DIRS = uniqDirs(given.length ? given : [process.env.CODEX_HOME || path.join(os.homedir(), '.codex')]);

// ---------- find session logs ----------
// Codex keeps sessions under sessions/YYYY/MM/DD and archived_sessions, often zstd-compressed.
const files = [];
const fileYear = name => Number((name.match(/rollout-(\d{4})-/) || [])[1]) || null;
function walk(dir) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.jsonl(\.zst)?$/.test(e.name)) {
      try {
        const st = fs.statSync(p);
        if ((fileYear(e.name) ?? 0) >= YEAR || new Date(st.mtimeMs).getFullYear() >= YEAR) files.push({ p, size: st.size });
      } catch (err) { log(`  skipped ${p}: ${err.message}`); }
    }
  }
}
for (const d of CODEX_DIRS) {
  if (!fs.existsSync(d)) { log(`No Codex folder at ${d}. Pass --codex-home <your .codex folder>.`); process.exit(2); }
  walk(path.join(d, 'sessions'));
  walk(path.join(d, 'archived_sessions'));
}
// The same session can sit in two folders (a copied backup); keep the largest copy of each file.
const byName = new Map();
for (const f of files) { const k = path.basename(f.p).replace(/\.zst$/, ''); const cur = byName.get(k); if (!cur || f.size > cur.size) byName.set(k, f); }
const unique = [...byName.values()];
const totalBytes = unique.reduce((a, f) => a + f.size, 0);
const noHistory = () => {
  log(`\nNo Codex sessions from ${YEAR} were found in ${CODEX_DIRS.join(', ')}, so there's nothing to wrap yet.`);
  log(`Use Codex for a few days and run this again. Older years: add --year ${YEAR - 1}.`);
  process.exit(2);
};
if (!unique.length) noHistory();
log(`Codex Wrapped ${YEAR}: reading ${unique.length} session files (${(totalBytes / 1e9).toFixed(2)} GB on disk) from ${CODEX_DIRS.join(', ')}`);

// ---------- scan in parallel ----------
const nWorkers = Math.max(1, Math.min(8, (os.cpus()?.length || 2) - 1, unique.length));
const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
for (const f of [...unique].sort((a, b) => b.size - a.size)) { const b = buckets.reduce((m, x) => (x.size < m.size ? x : m)); b.files.push(f.p); b.size += f.size; }

const t0 = Date.now();
let doneFiles = 0, lastPct = 0;
const wall = new Uint8Array(367 * 1440);
const parts = await Promise.all(buckets.filter(b => b.files.length).map(b => new Promise((resolve, reject) => {
  const w = new Worker(path.join(HERE, 'codex-worker.mjs'), { workerData: { files: b.files, year: YEAR } });
  w.on('message', m => {
    if (m.progress) {
      doneFiles++;
      const pct = Math.floor((doneFiles / unique.length) * 10) * 10;
      if (pct > lastPct) { lastPct = pct; log(`  ${pct}%`); }
    } else if (m.warn) log('  ' + m.warn);
    else if (m.done) { for (let i = 0; i < wall.length; i++) wall[i] |= m.minuteMap[i]; resolve(m.done); }
  });
  w.on('error', reject);
  w.on('exit', code => { if (code !== 0) reject(new Error(`History scanner exited with code ${code}.`)); });
})));
log(`  scanned in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---------- merge ----------
function mergeAgg(acc, p) {
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number') acc[k] = (acc[k] || 0) + v;
    else if (Array.isArray(v) && k === 'sessions') acc[k] = (acc[k] || []).concat(v);
    else if (Array.isArray(v)) acc[k] = (acc[k] || new Array(v.length).fill(0)).map((x, i) => x + v[i]);
    else if (k === 'firstPrompt') { if (v && (!acc[k] || v.ts < acc[k].ts)) acc[k] = v; }
    else if (k === 'longestPrompt') { if (v && (!acc[k] || v.words > acc[k].words)) acc[k] = v; }
    else if (v && typeof v === 'object') {
      acc[k] ||= {};
      for (const [kk, vv] of Object.entries(v)) {
        if (typeof vv === 'number') acc[k][kk] = (acc[k][kk] || 0) + vv;
        else { const t = (acc[k][kk] ||= {}); for (const [a, b] of Object.entries(vv)) t[a] = (t[a] || 0) + b; }
      }
    }
  }
  return acc;
}
const A = parts.reduce(mergeAgg, {});
A.hours ||= new Array(24).fill(0); A.weekdays ||= new Array(7).fill(0);
A.prompts ||= 0; A.sessions ||= []; A.days ||= {}; A.models ||= {};
if (!A.prompts) noHistory();

const pad = n => (n < 10 ? '0' + n : '' + n);
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- models ----------
function prettyModel(id) {
  const g = id.match(/^gpt-(\d+(?:\.\d+)?)(?:-([a-z]+))?/i);
  if (g) return `GPT-${g[1]}${g[2] ? ' ' + cap(g[2]) : ''}`;
  const o = id.match(/^(o\d+)(?:-([a-z]+))?/i);
  if (o) return `${o[1]}${o[2] ? ' ' + o[2] : ''}`;
  if (id === 'gpt-unknown') return 'GPT';
  return id;
}
const modelRows = {};
let tokIn = 0, tokOut = 0, tokCR = 0, tokCW = 0;
for (const [id, m] of Object.entries(A.models)) {
  tokIn += m.input; tokOut += m.output; tokCR += m.cacheRead; tokCW += m.cacheWrite;
  const name = prettyModel(id);
  const r = (modelRows[name] ||= { name, msgs: 0, tokens: 0, output: 0 });
  r.msgs += m.msgs; r.tokens += m.input + m.output + m.cacheRead + m.cacheWrite; r.output += m.output;
}
const totalMsgs = Object.values(modelRows).reduce((a, r) => a + r.msgs, 0) || 1;
const models = Object.values(modelRows).sort((a, b) => b.msgs - a.msgs).map(r => ({ ...r, share: r.msgs / totalMsgs }));

// ---------- days, streaks, time ----------
const activeDayKeys = Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs).sort();
let longest = 0, run = 0, prev = null, longestEnd = null;
for (const k of activeDayKeys) {
  const d = new Date(k + 'T12:00:00');
  run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
  if (run > longest) { longest = run; longestEnd = k; }
  prev = d;
}
const activeMinutes = A.sessions.reduce((a, s) => a + s.activeMin, 0); // agent time, parallel sessions add up
let wallMinutes = 0; const wallByDay = {};
const Y0 = new Date(YEAR, 0, 1).getTime();
for (let i = 0; i < wall.length; i++) if (wall[i]) { wallMinutes++; const k = dayKey(new Date(Y0 + i * 60000)); wallByDay[k] = (wallByDay[k] || 0) + 1; }
const biggest = activeDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
const sessionsMain = A.sessions.filter(s => s.prompts > 0);
const longestSession = sessionsMain.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
const sortedLens = sessionsMain.map(s => s.activeMin).sort((a, b) => a - b);
const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;

// ---------- projects, use cases, tools ----------
const projMap = {};
for (const s of sessionsMain) {
  const name = s.project || 'unknown';
  const p = (projMap[name] ||= { name, minutes: 0, sessions: 0, prompts: 0 });
  p.minutes += s.activeMin; p.sessions++; p.prompts += s.prompts;
}
const projects = Object.values(projMap).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts);
const caseMap = {};
for (const s of sessionsMain) { const c = (caseMap[s.cat] ||= { name: s.cat, sessions: 0, prompts: 0 }); c.sessions++; c.prompts += s.prompts; }
const caseTotal = sessionsMain.reduce((a, s) => a + s.prompts, 0) || 1;
const useCases = Object.values(caseMap).sort((a, b) => b.prompts - a.prompts).map(c => ({ ...c, share: c.prompts / caseTotal }));
const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));

// ---------- personality ----------
const T = A.tools || {};
const builds = (T.Edit || 0) + (T.Write || 0);
const reads = (T.Read || 0) + (T.Grep || 0) + (T.LS || 0) + (T.WebSearch || 0);
const hoursTotal = A.hours.reduce((a, b) => a + b, 0) || 1;
const share = (from, to) => { let n = 0; for (let h = from; h !== to; h = (h + 1) % 24) n += A.hours[h]; return n / hoursTotal; };
const sessionsN = Math.max(1, sessionsMain.length);
const activeDaysN = Math.max(1, activeDayKeys.length);
const clamp = x => Math.max(0, Math.min(1, x));
const caseShare = name => (caseMap[name]?.prompts || 0) / caseTotal;
const skillUses = Object.values(A.skills || {}).reduce((a, b) => a + b, 0);
const traits = {
  build: builds / Math.max(1, builds + reads),
  night: share(21, 4),
  early: share(5, 10),
  delegate: clamp((A.subagentsSpawned || 0) / sessionsN / 3),
  marathon: clamp(medianSession / 90),
  polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
  toolsmith: clamp(((T.MCP || 0) / Math.max(1, toolTotal)) / 0.08 + skillUses / sessionsN / 2),
  shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
  research: reads / Math.max(1, builds + reads),
  variety: clamp(projects.length / 25),
  speed: clamp(sessionsN / activeDaysN / 8),
};
const ARCHETYPES = [
  { key: 'architect', name: 'The Architect', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#000000', '#FFFFFF'],
    tagline: 'You came to build, and you built a lot.', desc: 'Most of your Codex time went into making things: new files, big patches, whole systems. You think in blueprints and let Codex lay the bricks.' },
  { key: 'owl', name: 'The Night Owl', score: traits.night * 1.6, colors: ['#000000', '#FFFFFF'],
    tagline: 'Your best ideas show up after dark.', desc: 'A big share of your prompts landed after 9 PM. While everyone else slept, you and Codex were shipping.' },
  { key: 'lark', name: 'The Early Bird', score: traits.early * 1.4, colors: ['#000000', '#FFFFFF'],
    tagline: 'Coffee, then Codex.', desc: 'You get your best work done before most people open their laptops. Your mornings are where the magic happens.' },
  { key: 'delegator', name: 'The Delegator', score: traits.delegate * 1.1, colors: ['#000000', '#FFFFFF'],
    tagline: 'Why do it alone when you can run a team?', desc: 'You spun up subagents like a manager with an unlimited hiring budget. You run Codex like a team, not a chat.' },
  { key: 'shipper', name: 'The Shipper', score: traits.shipper, colors: ['#000000', '#FFFFFF'],
    tagline: 'If it is not committed, it did not happen.', desc: 'Your sessions end in commits. You treat Codex as a teammate who has to get things out the door.' },
  { key: 'toolsmith', name: 'The Toolsmith', score: traits.toolsmith * 0.9, colors: ['#000000', '#FFFFFF'],
    tagline: 'You built the tools that build the things.', desc: 'Skills and connectors run your workflow. You have turned Codex into your own custom machine.' },
  { key: 'marathoner', name: 'The Marathoner', score: traits.marathon * 0.85, colors: ['#000000', '#FFFFFF'],
    tagline: 'You do not start a session. You move in.', desc: 'Your sessions run long and deep. Once you pick up a problem, you stay with it until it is done.' },
  { key: 'speedrunner', name: 'The Speedrunner', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#000000', '#FFFFFF'],
    tagline: 'In, done, next.', desc: 'Lots of short, sharp sessions. You know exactly what you want, you ask for it, and you move on.' },
  { key: 'wordsmith', name: 'The Wordsmith', score: caseShare('Writing & content') * 1.8, colors: ['#000000', '#FFFFFF'],
    tagline: 'Your keyboard has a voice.', desc: 'Scripts, posts, emails, and outlines. Codex was your writing partner as much as your coding partner.' },
  { key: 'detective', name: 'The Detective', score: caseShare('Fixing bugs') * 1.8 + traits.research * 0.15, colors: ['#000000', '#FFFFFF'],
    tagline: 'No bug survives you.', desc: 'You spent the year hunting down what was broken and why. Error messages do not scare you. They tell you where to look.' },
  { key: 'explorer', name: 'The Explorer', score: traits.variety * 0.6 + traits.research * 0.3, colors: ['#000000', '#FFFFFF'],
    tagline: 'A new project every time you blink.', desc: 'You bounced across more projects than most people touch in a career. Curiosity is your operating system.' },
  { key: 'diplomat', name: 'The Diplomat', score: traits.polite * 0.8, colors: ['#000000', '#FFFFFF'],
    tagline: 'Manners, even with machines.', desc: 'You said please and thank you more than almost anyone. When the AI takes over, you are on the safe list.' },
];
const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));
const meanHour = A.hours.reduce((a, n, h) => a + n * h, 0) / hoursTotal;
const code = [
  traits.build >= 0.3 ? 'B' : 'R',
  (A.subagentsSpawned || 0) / sessionsN >= 0.5 ? 'D' : 'S',
  traits.night > traits.early || meanHour >= 15 ? 'O' : 'L',
  medianSession >= 20 ? 'M' : 'Q',
].join('');
const codeLegend = {
  B: ['Builder', 'You write more than you read.'], R: ['Reader', 'You explore before you touch anything.'],
  D: ['Delegator', 'You hand work to subagents.'], S: ['Solo', 'You and Codex, one on one.'],
  O: ['Owl', 'You peak late.'], L: ['Lark', 'You peak early.'],
  M: ['Marathon', 'Long, deep sessions.'], Q: ['Quick', 'Short, sharp sessions.'],
};

// ---------- name ----------
let name = arg('name', null);
if (!name || name === true) {
  try { name = execSync('git config --global user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(/\s+/)[0]; } catch { name = null; }
  if (!name) { try { name = os.userInfo().username; } catch { name = 'You'; } }
  name = cap(String(name));
}

// ---------- assemble ----------
const heat = {};
for (const k of activeDayKeys) heat[k] = A.days[k].prompts || Math.max(1, Math.round((A.days[k].msgs || 0) / 4));
const peakHour = A.hours.indexOf(Math.max(...A.hours));
const fmtHour = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const clockLabel = peakHour >= 21 || peakHour < 4 ? 'Night Owl' : peakHour < 10 ? 'Early Bird' : peakHour < 13 ? 'Morning Builder' : peakHour < 18 ? 'Afternoon Grinder' : 'Evening Shipper';
const firstDay = activeDayKeys[0] || null;
const coverageGap = firstDay ? Math.round((new Date(firstDay) - new Date(`${YEAR}-01-01`)) / 864e5) : 0;
const totalTokens = tokIn + tokOut + tokCR + tokCW;
const tokenDays = activeDayKeys.filter(day => A.days[day].codexTokens > 0).length;

const data = {
  version: 1, year: YEAR, name, generatedAt: new Date().toISOString(), assistant: 'Codex',
  coverage: { firstDay, lastDay: activeDayKeys.at(-1) || null, codeFirstDay: firstDay, partial: coverageGap > 20, files: unique.length },
  totals: {
    sessions: sessionsMain.length, prompts: A.prompts || 0, replies: A.assistantTurns || 0,
    activeHours: Math.round(wallMinutes / 60), minutes: Math.round(wallMinutes), agentHours: Math.round(activeMinutes / 60), activeDays: activeDayKeys.length, longestStreak: longest, streakEnd: longestEnd,
    tokens: totalTokens, input: tokIn, output: tokOut, cacheRead: tokCR, cacheWrite: tokCW,
    agentWords: A.agentWords || 0, promptWords: A.promptWords || 0, linesWritten: A.linesWritten || 0,
    filesTouched: A.filesTouched || 0, subagents: A.subagentsSpawned || 0, commits: A.gitCommits || 0, pushes: A.gitPushes || 0,
    webSearches: A.webSearches || 0, webFetches: 0, toolCalls: toolTotal, projects: projects.length,
    versions: Object.keys(A.versions || {}).length, medianSessionMin: medianSession, chats: 0, codeSessions: sessionsMain.length,
  },
  chat: null,
  value: null, // no API-price estimate: there is no local price list for Codex's models
  usageEstimate: estimateUsage({ days: A.benchmarkDays, timedPrompts: A.benchmarkPrompts, prompts: A.benchmarkCandidatePrompts, turns: A.benchmarkTurns }),
  tokenPlacement: estimateTokenPlacement(totalTokens, tokenDays),
  models: models.slice(0, 6),
  projects: projects.slice(0, 5).map(p => ({ name: p.name, hours: Math.round(p.minutes / 6) / 10, sessions: p.sessions, prompts: p.prompts })),
  skills: top(A.skills, 5), slash: [], tools: top(A.tools, 8),
  mcp: top(A.mcp, 5), agentTypes: top(A.agentTypes, 5),
  langs, useCases: useCases.slice(0, 8),
  clock: { hours: A.hours, peakHour, peakLabel: fmtHour(peakHour), label: clockLabel }, weekdays: A.weekdays,
  heat,
  biggestDay: biggest ? { date: biggest, prompts: A.days[biggest].prompts, hours: Math.round((wallByDay[biggest] || 0) / 6) / 10, agentHours: Math.round(A.days[biggest].minutes / 6) / 10, sessions: A.days[biggest].sessions } : null,
  longestSession: longestSession ? { project: longestSession.project, minutes: longestSession.activeMin, date: dayKey(new Date(longestSession.start)), prompts: longestSession.prompts } : null,
  receipts: {
    absolutelyRight: A.absolutelyRight || 0, greatQuestion: A.greatQuestion || 0, please: A.please || 0, thanks: A.thanks || 0,
    sorry: A.sorry || 0, swears: A.swears || 0, pushback: A.pushback || 0, interrupts: A.interrupts || 0, allCaps: A.allCaps || 0,
    questions: A.questions || 0, wow: A.wow || 0,
  },
  firstPrompt: A.firstPrompt ? { date: dayKey(new Date(A.firstPrompt.ts)), text: A.firstPrompt.text, project: A.firstPrompt.project } : null,
  entrypoints: A.entrypoints || {},
  personality: { key: persona.key, name: persona.name, tagline: persona.tagline, desc: persona.desc, colors: persona.colors, runnerUp: runnerUp.name,
    code, legend: code.split('').map(c => ({ letter: c, word: codeLegend[c][0], line: codeLegend[c][1] })),
    traits: [
      { label: 'Builder', value: traits.build }, { label: 'Night owl', value: traits.night },
      { label: 'Delegator', value: traits.delegate }, { label: 'Marathoner', value: traits.marathon },
    ] },
};

// ---------- render ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const jsonPath = path.join(OUT_DIR, `codex-wrapped-${YEAR}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
const tpl = fs.readFileSync(path.join(ROOT, 'assets', 'template.html'), 'utf8');
const svgData = f => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ROOT, 'assets', f)).toString('base64');
const html = tpl
  .replaceAll('__RECAP_FONT__', fs.readFileSync(path.join(ROOT, 'assets', 'fonts', 'InterVariable.woff2')).toString('base64'))
  .replaceAll('__VN_LOGO_WHITE__', svgData('vn-logo-white.svg'))
  .replaceAll('__VN_LOGO_INK__', svgData('vn-logo-ink.svg'))
  .replaceAll('__VN_ICON__', svgData('vn-icon-ink.svg'))
  .replace('/*__WRAPPED_DATA__*/null', () => JSON.stringify(data).replace(/</g, '\\u003c'));
const htmlPath = path.join(OUT_DIR, `codex-wrapped-${YEAR}.html`);
fs.writeFileSync(htmlPath, html);

const t = data.totals;
log('');
log(`Done. ${t.prompts.toLocaleString()} prompts, ${t.activeHours.toLocaleString()} hours, ${t.activeDays} active days, top model ${models[0]?.name || 'n/a'}, personality ${persona.name}.`);
if (data.coverage.partial) log(`Note: your Codex history on this computer starts ${firstDay}.`);
console.log(htmlPath);

if (OPEN) {
  try {
    await openReport(htmlPath);
    log('Browser launch requested for your report.');
  } catch (err) {
    log(`The report was saved, but the browser launch could not be confirmed: ${err.message}`);
    log(`Open this file manually: ${htmlPath}`);
  }
}
