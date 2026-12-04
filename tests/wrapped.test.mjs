import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { zstdCompressSync } from 'node:zlib';
import vm from 'node:vm';
import { estimateTokenPlacement } from '../scripts/token-placement.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const cli = path.join(repo, 'scripts', 'codex-wrapped.mjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-wrapped-test-'));
after(() => {
  assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('vn-wrapped-test-'));
  fs.rmSync(root, { recursive: true, force: true });
});
const id = '11111111-1111-4111-8111-111111111111';
const filename = `rollout-2026-06-01T12-00-00-${id}.jsonl`;
let sequence = 0;

test('token placement fits the benchmark and scales full-report totals by active token days', () => {
  const placement = estimateTokenPlacement(445_159_943 * 8, 40);
  assert.ok(Math.abs(placement.estimatedTopPct - 10) < .00001);
  assert.equal(placement.tokensPerActiveDay, 89_031_989);
  assert.equal(estimateTokenPlacement(445_159_943, 5).estimatedTopPct, placement.estimatedTopPct);
  assert.equal(estimateTokenPlacement(445_159_943, 0), null);
});
const event = (type, payload, minute = 0) => ({
  timestamp: `2026-06-01T12:${String(minute).padStart(2, '0')}:00.000Z`, type, payload,
});
function records({ legacy = false, prompt = 'Build a dashboard', cwd = '/Users/Alex/Demo Project' } = {}) {
  return [
    event('session_meta', { id, cwd, timestamp: '2026-06-01T12:00:00.000Z' }),
    event('turn_context', { model: 'gpt-6.1-sol' }),
    event('event_msg', legacy ? { type: 'user_message', message: prompt } : {
      type: 'item_completed', item: { id: 'user-1', type: 'UserMessage', content: [{ type: 'text', text: prompt }] },
    }, 1),
    // The same message in response_item must never count as a second prompt.
    event('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] }, 1),
    event('event_msg', legacy ? { type: 'agent_message', message: 'Built it.' } : {
      type: 'item_completed', item: { id: 'agent-1', type: 'AgentMessage', content: [{ type: 'text', text: 'Built it.' }] },
    }, 2),
    event('event_msg', { type: 'token_count', info: {
      total_token_usage: { total_tokens: 140 }, last_token_usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 40 },
    } }, 2),
    ...(!legacy ? [event('token_usage_record', { response_id: 'r1', usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 40 } }, 2)] : []),
  ];
}
function fixture(rows = records(), { compressed = false, archived = false, raw } = {}) {
  const base = path.join(root, `${++sequence} Alex's Work & Recap`);
  const home = path.join(base, 'Codex Home');
  const out = path.join(base, 'Output Files');
  const folder = path.join(home, archived ? 'archived_sessions' : 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const content = Buffer.from(raw ?? rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const file = path.join(folder, filename + (compressed ? '.zst' : ''));
  fs.writeFileSync(file, compressed ? zstdCompressSync(content) : content);
  return { home, out, file };
}
function run(f, args = [], nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, cli, '--year', '2026', '--codex-home', f.home, '--out', f.out, '--no-open', '--name', 'Alex', ...args], {
    cwd: os.tmpdir(), env: { ...process.env, CODEX_HOME: f.home }, encoding: 'utf8', timeout: 20_000,
  });
}
function output(f, result) {
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const data = JSON.parse(fs.readFileSync(path.join(f.out, 'codex-wrapped-2026.json'), 'utf8'));
  const html = fs.readFileSync(path.join(f.out, 'codex-wrapped-2026.html'), 'utf8');
  const embedded = html.match(/<script id="wrapped-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(embedded), data);
  for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!match[1].includes('application/json')) new vm.Script(match[2]);
  }
  assert.ok(!html.includes('src="__VN_LOGO_WHITE__"'));
  assert.ok(!html.includes('src="__VN_LOGO_INK__"'));
  assert.ok(!html.includes('src="__VN_ICON__"'));
  assert.ok(!html.includes('__RECAP_FONT__'));
  assert.ok(html.includes('data:font/woff2;base64,'));
  assert.equal(data.totals.prompts, 1);
  assert.equal(data.totals.replies, 1);
  assert.equal(data.totals.tokens, 140);
  assert.equal(data.tokenPlacement.totalTokens, 140);
  assert.equal(data.tokenPlacement.tokenDays, 1);
  assert.equal(data.projects[0].name, 'Demo Project');
  return { data, html };
}

for (const legacy of [false, true]) {
  for (const compressed of [false, true]) {
    test(`${legacy ? 'older' : 'current'} events, ${compressed ? 'compressed' : 'plain'} history, paths with spaces`, () => {
      const f = fixture(records({ legacy }), { compressed });
      output(f, run(f));
    });
  }
}
test('Windows project paths work on every OS', () => {
  const f = fixture(records({ cwd: 'C:\\Users\\Alex\\Demo Project' }));
  output(f, run(f));
});
test('JSON field order and whitespace do not change the recap', () => {
  const rows = records().map(({ timestamp, type, payload }) => ({ type, payload, timestamp }));
  const raw = rows.map(row => JSON.stringify(row).replaceAll('\":', '\": ')).join('\r\n');
  const f = fixture([], { raw });
  output(f, run(f));
});
test('prompt replacement sequences, HTML, and Unicode survive embedding literally', () => {
  const prompt = "Explain $' $& $` $$ __VN_LOGO_WHITE__ __VN_ICON__ </script><script>sample</script> — Olá 👋";
  const f = fixture(records({ prompt }));
  const { data, html } = output(f, run(f));
  assert.equal(data.firstPrompt.text, prompt);
  assert.ok(!html.includes('</script><script>sample'));
});
test('archived history and copied backups count once', () => {
  const f = fixture(records(), { archived: true });
  fs.mkdirSync(path.join(f.home, 'sessions'));
  fs.copyFileSync(f.file, path.join(f.home, 'sessions', filename));
  output(f, run(f));
});
test('CODEX_HOME works without a command-line path', () => {
  const f = fixture();
  const result = spawnSync(process.execPath, [cli, '--year', '2026', '--out', f.out, '--no-open'], {
    encoding: 'utf8', timeout: 20_000, env: { ...process.env, CODEX_HOME: f.home },
  });
  output(f, result);
});
test('empty history explains the problem and creates no demo output', () => {
  const f = fixture([], { raw: '' });
  const result = run(f);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /No Codex sessions/);
  assert.ok(!fs.existsSync(f.out));
});
test('a supported seven-day history generates an estimated percentage from completed turn timings', () => {
  const rows = [event('session_meta', { id, cwd: '/Users/Alex/Demo Project', source: 'cli' })];
  for (let day = 1; day <= 7; day++) {
    const start = Date.parse(`2026-06-0${day}T12:00:00Z`);
    const row = (offset, type, payload) => ({ timestamp: new Date(start + offset * 60_000).toISOString(), type, payload });
    rows.push(row(0, 'event_msg', { type: day % 2 ? 'task_started' : 'turn_started', turn_id: `t${day}` }));
    rows.push(row(0, 'event_msg', { type: 'user_message', message: 'Build a dashboard' }));
    for (let minute = 15; minute <= 180; minute += 15) rows.push(row(minute, 'response_item', { type: 'message', role: 'assistant', content: [] }));
    rows.push(row(180, 'event_msg', { type: day % 2 ? 'task_complete' : 'turn_complete', turn_id: `t${day}` }));
  }
  const f = fixture(rows);
  const result = run(f);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(f.out, 'codex-wrapped-2026.json'), 'utf8'));
  assert.equal(data.totals.prompts, 7);
  assert.equal(data.usageEstimate.status, 'estimated');
  assert.equal(data.usageEstimate.topPct, 10);
  assert.equal(data.usageEstimate.medianHours, 3);
  assert.equal(data.usageEstimate.timingCoverage, 1);
  assert.equal(data.usageEstimate.benchmark.figure, '10(b)');
  for (const source of ['exec', undefined]) {
    const unsupported = structuredClone(rows);
    unsupported[0].payload.source = source;
    const other = fixture(unsupported);
    const generated = run(other);
    assert.equal(generated.status, 0, generated.stderr);
    const result = JSON.parse(fs.readFileSync(path.join(other.out, 'codex-wrapped-2026.json'), 'utf8'));
    assert.equal(result.usageEstimate.status, 'unavailable', `source: ${source}`);
  }
  const child = structuredClone(rows);
  child[0].payload.source = { subagent: { thread_spawn: {} } };
  fs.writeFileSync(path.join(f.home, 'sessions', 'child.jsonl'), child.map(row => JSON.stringify(row)).join('\n'));
  const withChild = run(f);
  assert.equal(withChild.status, 0, withChild.stderr);
  const combined = JSON.parse(fs.readFileSync(path.join(f.out, 'codex-wrapped-2026.json'), 'utf8'));
  assert.equal(combined.totals.prompts, 7);
  assert.equal(combined.usageEstimate.topPct, 10);
});
test('older histories without turn boundaries never acquire a fabricated percentile', () => {
  const f = fixture(records({ legacy: true }));
  const { data } = output(f, run(f));
  assert.equal(data.usageEstimate.status, 'unavailable');
  assert.equal(data.usageEstimate.topPct, null);
});
test('malformed lines are skipped without losing valid records', () => {
  const f = fixture([], { raw: 'broken\nnull\n' + records().map(row => JSON.stringify(row)).join('\n') });
  output(f, run(f));
});
test('a corrupt archive is reported and a healthy session still generates a recap', () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.home, 'sessions', 'broken.jsonl.zst'), 'invalid compressed bytes');
  const result = run(f);
  output(f, result);
  assert.match(result.stderr, /skipped broken/);
});
test('unsupported Node runtime receives an actionable setup message', () => {
  const f = fixture();
  const result = run(f, [], ['--import', 'data:text/javascript,import zlib from "node:zlib";Object.defineProperty(zlib,"createZstdDecompress",{value:undefined});']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /install the current Node.js LTS/);
  assert.ok(!fs.existsSync(f.out));
});
test('help and invalid options do not scan personal history', () => {
  const f = fixture();
  assert.match(run(f, ['--help']).stdout, /Run: node/);
  for (const args of [['--year', 'oops'], ['--out'], ['--typo']]) {
    const result = run(f, args);
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.doesNotMatch(result.stderr, /reading \d+ session/);
  }
  assert.ok(!fs.existsSync(f.out));
});
test('invalid page data stops with a recovery message; demo requires an explicit flag', () => {
  const template = fs.readFileSync(path.join(repo, 'assets', 'template.html'), 'utf8');
  const code = template.match(/<script>([\s\S]*?)<\/script>/)[1];
  const body = { textContent: '' };
  const context = { document: { body, getElementById: () => ({ textContent: 'invalid JSON' }) }, location: { search: '' }, URLSearchParams };
  assert.throws(() => vm.runInNewContext(code, context), /Missing or invalid recap data/);
  assert.match(body.textContent, /run Codex Wrapped again/);
  // Stop after data initialization to check explicit sample mode without a browser DOM.
  const dataCode = code.slice(0, code.indexOf('const MUTED_START'));
  const demo = vm.runInNewContext(dataCode + '\nD', { ...context, location: { search: '?demo=1' } });
  assert.equal(demo.name, 'Alex');
  assert.equal(demo.totals.prompts, 9431);
});
