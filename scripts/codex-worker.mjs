// Codex Wrapped: scans a batch of Codex session logs (rollout-*.jsonl or .jsonl.zst)
// and returns aggregates in the same shape as scan-worker.mjs. Runs in a worker thread. Read-only.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { GAP_CAP_MS, categorize, dayKey, inc, newAgg, scorePrompt, scoreReply } from './common.mjs';
import { LANGS } from './langs.mjs';
import { TurnRuntime } from './usage-benchmark.mjs';

const { files, year } = workerData;

const A = newAgg();
const YEAR_START = new Date(year, 0, 1).getTime();
const minuteMap = new Uint8Array(367 * 1440);
const markMinutes = (from, to) => {
  const a = Math.max(0, Math.floor((from - YEAR_START) / 60000)), b = Math.min(minuteMap.length - 1, Math.floor((to - YEAR_START) / 60000));
  for (let i = a; i <= b; i++) minuteMap[i] = 1;
};
const seenItems = new Set();
const seenResponses = new Set();
const fileSet = new Set();
const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, codexTokens: 0, sessions: 0 });

// Codex Desktop puts chats without a project in Documents/Codex/<date>/<slug>; group those together.
function projectName(cwd) {
  if (!cwd) return null;
  const c = String(cwd).replace(/^file:\/\/\/?/, '');
  if (/[\\/]Codex[\\/]\d{4}-\d{2}-\d{2}[\\/]/.test(c)) return 'Codex chats';
  return c.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || null;
}

function langOf(fp, weight) {
  const base = String(fp).split(/[\\/]/).pop().toLowerCase();
  const ext = base === 'dockerfile' ? 'dockerfile' : base.includes('.') ? base.split('.').pop() : '';
  if (LANGS[ext]) inc(A.langs, LANGS[ext], weight);
}

async function processFile(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  A.files++; A.bytes += stat.size;
  const fileId = (path.basename(file).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/) || [])[1];

  const S = {
    cwd: null, start: 0, end: 0, last: 0, activeMs: 0, prompts: 0, msgs: 0, tokens: 0,
    text: '', textPrompts: 0, days: new Set(), model: null, cut: 0, isSub: false, skills: new Set(),
    hasUsageRecords: false, pending: {}, lastTotal: -1, timingEligible: false, nonInteractiveSource: false,
  };
  const runtime = new TurnRuntime(year);
  const eligibleTiming = ts => S.timingEligible && !S.isSub && Number.isFinite(ts) && (!S.cut || ts >= S.cut);

  const touch = (ts, kind) => {
    if (!ts) return false;
    const d = new Date(ts);
    if (d.getFullYear() !== year) return false;
    if (S.cut && ts < S.cut) return false; // history replayed into a fork or subagent thread
    if (S.isSub) return true;
    if (!S.start || ts < S.start) S.start = ts;
    if (ts > S.end) S.end = ts;
    if (S.last && ts > S.last) {
      const add = Math.min(ts - S.last, GAP_CAP_MS);
      S.activeMs += add;
      day(dayKey(d)).minutes += add / 60000;
      markMinutes(ts - add, ts);
    }
    if (ts > S.last) S.last = ts;
    if (kind) S.days.add(dayKey(d));
    return true;
  };

  const addUsage = (model, u, ts) => {
    const m = (A.models[model || 'gpt-unknown'] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    const cached = u.cached_input_tokens || 0;
    m.msgs++;
    m.input += Math.max(0, (u.input_tokens || 0) - cached); // OpenAI's input count includes the cached part
    m.cacheRead += cached;
    m.cacheWrite += u.cache_write_input_tokens || 0;
    m.output += u.output_tokens || 0;
    const tok = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_write_input_tokens || 0);
    S.tokens += tok;
    day(dayKey(new Date(ts))).codexTokens += tok;
  };

  const source = fs.createReadStream(file);
  const input = file.endsWith('.zst') ? source.pipe(zlib.createZstdDecompress()) : source;
  if (source !== input) source.on('error', err => input.destroy(err));
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  try {
  for await (const line of rl) {
    // Avoid parsing large tool outputs in the usual envelope format. Fall back
    // to JSON parsing below when a release changes field order or whitespace.
    const envelope = line.match(/^\{"timestamp":"([^"]+)","type":"(response_item|world_state|compacted)",/);
    if (envelope) {
      const ts = Date.parse(envelope[1]);
      if (eligibleTiming(ts) && envelope[2] === 'response_item' && !/"role"\s*:\s*"user"/.test(line.slice(0, 200))) runtime.output(ts);
      touch(ts, null); continue;
    }
    // JSON field order and whitespace vary between Codex releases.
    if (line.length > 4e6) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o !== 'object') continue;
    const type = o.type;
    if (type === 'response_item' || type === 'world_state' || type === 'compacted') {
      // Message events are authoritative; response items can mirror the same text.
      if (eligibleTiming(Date.parse(o.timestamp)) && type === 'response_item' && o.payload?.role !== 'user') runtime.output(Date.parse(o.timestamp));
      touch(Date.parse(o.timestamp), null);
      continue;
    }
    const ts = Date.parse(o.timestamp);
    const p = o.payload || {};

    if (type === 'session_meta') {
      if (!fileId || p.id === fileId) {
        if (!S.cwd && p.cwd) S.cwd = p.cwd;
        const t0 = Date.parse(p.timestamp);
        if (t0) S.cut = Math.max(S.cut, t0 - 2000);
        S.nonInteractiveSource = p.source === 'exec' || !!p.source?.internal || (p.thread_source != null && p.thread_source !== 'user');
        S.timingEligible = !S.nonInteractiveSource && (p.source === 'cli' || p.source === 'vscode' || p.thread_source === 'user');
        if (p.thread_source === 'subagent' || p.parent_thread_id || p.source?.subagent || p.source?.sub_agent) {
          if (!S.isSub) { S.isSub = true; A.subagentsSpawned++; inc(A.agentTypes, 'codex-subagent'); A.subagentFiles++; }
        }
        if (p.cli_version) A.versions['codex-' + p.cli_version] = 1;
      }
      continue;
    }
    if (type === 'event_msg' && eligibleTiming(ts)) {
      if (p.type === 'task_started' || p.type === 'turn_started') runtime.start(ts, p.turn_id);
      if (p.type === 'task_complete' || p.type === 'turn_complete') runtime.complete(ts, p.turn_id);
      if (p.type === 'turn_aborted') runtime.current = null;
    }
    if (!touch(ts, null)) continue;
    const d = new Date(ts);

    if (type === 'turn_context') { if (p.model) S.model = p.model; continue; }

    if (type === 'token_usage_record') {
      S.hasUsageRecords = true;
      const id = p.response_id;
      if (id && seenResponses.has(id)) continue;
      if (id) seenResponses.add(id);
      if (p.usage) addUsage(S.model, p.usage, ts);
      continue;
    }

    if (type !== 'event_msg') continue;

    if (p.type === 'token_count') {
      // Older logs have no token_usage_record; fall back to these when the file never had one.
      const tot = p.info?.total_token_usage?.total_tokens, last = p.info?.last_token_usage;
      if (last && tot != null && tot !== S.lastTotal) {
        S.lastTotal = tot;
        (S.pending[S.model || 'gpt-unknown'] ||= []).push({ u: last, ts });
      }
      continue;
    }
    if (p.type === 'turn_aborted') { if (p.reason === 'interrupted' && !S.isSub) A.interrupts++; continue; }
    // Earlier CLI versions use user_message / agent_message rather than
    // item_completed. Do not also count their response_item mirrors.
    const it = p.type === 'user_message'
      ? { type: 'UserMessage', content: [{ type: 'text', text: p.message }] }
      : p.type === 'agent_message'
        ? { type: 'AgentMessage', content: [{ type: 'text', text: p.message }] }
        : p.type === 'item_completed' ? p.item : null;
    if (!it) continue;
    if (it.id) { if (seenItems.has(it.id)) continue; seenItems.add(it.id); }
    if (it.type !== 'UserMessage' && eligibleTiming(ts)) runtime.output(ts);

    switch (it.type) {
      case 'UserMessage': {
        if (S.isSub) break;
        const text = (it.content || []).filter(c => c && c.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n').trim();
        if (!text || text.startsWith('<')) break;
        if (!S.nonInteractiveSource) A.benchmarkCandidatePrompts++;
        if (eligibleTiming(ts)) runtime.user(ts);
        touch(ts, 'prompt');
        A.prompts++; S.prompts++;
        day(dayKey(d)).prompts++;
        A.hours[d.getHours()]++;
        A.weekdays[d.getDay()]++;
        inc(A.entrypoints, 'codex');
        const words = scorePrompt(A, text);
        if (S.textPrompts < 3) { S.text += ' ' + text.slice(0, 1500); S.textPrompts++; }
        const snippet = text.replace(/\s+/g, ' ').slice(0, 160);
        if (!A.firstPrompt || ts < A.firstPrompt.ts) A.firstPrompt = { ts, text: snippet, project: projectName(S.cwd) };
        if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
        break;
      }
      case 'AgentMessage': {
        for (const c of it.content || []) if (c && typeof c.text === 'string') scoreReply(A, c.text);
        if (!S.isSub) { A.assistantTurns++; S.msgs++; day(dayKey(d)).msgs++; touch(ts, 'msg'); }
        break;
      }
      case 'CommandExecution': {
        const cmd = Array.isArray(it.command) ? it.command.join(' ') : String(it.command || '');
        let named = false;
        for (const pc of it.parsed_cmd || []) {
          if (pc.type === 'read') { inc(A.tools, 'Read'); named = true; if (pc.path || pc.name) langOf(pc.path || pc.name, 1); }
          else if (pc.type === 'search') { inc(A.tools, 'Grep'); named = true; }
          else if (pc.type === 'list_files') { inc(A.tools, 'LS'); named = true; }
        }
        if (!named) inc(A.tools, 'Shell');
        if (/\bgit\b[^\n]*\bcommit\b/.test(cmd)) A.gitCommits++;
        if (/\bgit\b[^\n]*\bpush\b/.test(cmd)) A.gitPushes++;
        for (const m of cmd.matchAll(/([\w.-]+)[\\/]+SKILL\.md/gi)) S.skills.add(m[1]);
        break;
      }
      case 'FileChange': {
        for (const [fp, c] of Object.entries(it.changes || {})) {
          inc(A.tools, c.type === 'add' ? 'Write' : 'Edit');
          langOf(fp, 3);
          if (fileSet.size < 200000 && c.type !== 'delete') fileSet.add(fp);
          if (c.type === 'add' && typeof c.content === 'string') A.linesWritten += c.content.split('\n').length;
          else if (typeof c.unified_diff === 'string') {
            for (const l of c.unified_diff.split('\n')) if (l.startsWith('+') && !l.startsWith('+++')) A.linesWritten++;
          }
        }
        break;
      }
      case 'McpToolCall': { inc(A.tools, 'MCP'); inc(A.mcp, it.server || 'mcp'); break; }
      case 'WebSearch': { inc(A.tools, 'WebSearch'); A.webSearches++; break; }
      case 'Extension': {
        if (it.kind === 'web.search') { inc(A.tools, 'WebSearch'); A.webSearches++; }
        else if (it.kind) inc(A.tools, it.kind);
        break;
      }
      case 'ImageView': { inc(A.tools, 'ImageView'); break; }
      case 'CollabAgentToolCall': { if (it.tool) inc(A.tools, 'Agent'); break; }
    }
  }
  } finally {
    rl.close();
    source.destroy();
    if (input !== source) input.destroy();
  }

  if (!S.isSub) {
    for (const [date, hours] of Object.entries(runtime.days)) A.benchmarkDays[date] = (A.benchmarkDays[date] || 0) + hours;
    A.benchmarkPrompts += runtime.prompts;
    A.benchmarkTurns += runtime.turns;
  }
  if (!S.hasUsageRecords) for (const [model, list] of Object.entries(S.pending)) for (const { u, ts } of list) addUsage(model, u, ts);
  for (const s of S.skills) inc(A.skills, s);

  if (S.isSub || !S.start || !S.prompts) return;
  for (const k of S.days) day(k).sessions++;
  A.sessions.push({
    project: projectName(S.cwd) || 'Codex', cwd: S.cwd, start: S.start, end: S.end,
    activeMin: Math.round(S.activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
    entry: 'codex', cat: categorize(S.text), weekday: new Date(S.start).getDay(),
  });
}

for (const f of files) {
  try { await processFile(f); } catch (e) { parentPort.postMessage({ warn: `skipped ${path.basename(f)}: ${e.message}` }); }
  parentPort.postMessage({ progress: 1 });
}
A.filesTouched = fileSet.size;
parentPort.postMessage({ done: A, minuteMap });
