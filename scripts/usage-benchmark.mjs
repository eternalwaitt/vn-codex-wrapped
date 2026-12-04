// Frozen public reference. No requests, user submissions, or runtime updates.
export const BENCHMARK = Object.freeze({
  id: 'openai-codex-org-runtime-2026-06-11',
  title: 'The Shift to Agentic AI: Evidence from Codex',
  source: 'https://arxiv.org/html/2606.26959v1#S5.SS2',
  figure: '10(b)',
  extraction: 'Approximate manual readings at the last plotted date; thresholds rounded upward.',
  published: '2026-06-25',
  snapshot: '2026-06-11',
  cohort: 'organizational Codex users active on the reference day',
  // Approximate last plotted values: p50 .4h, p75 1.1h, p90 2.3h,
  // p95 4.1h, p99 12.4h. Round thresholds upward to avoid false precision.
  bands: [
    { topPct: 50, hours: 0.5 }, { topPct: 25, hours: 1.2 },
    { topPct: 10, hours: 2.5 }, { topPct: 5, hours: 4.5 },
    { topPct: 1, hours: 13 },
  ],
});

// This is a local timing proxy, not the study's server-side latency measure.
// Only completed interactive turns count. Long gaps are dropped, not capped.
export class TurnRuntime {
  constructor(year) { this.year = year; this.current = null; this.pendingUsers = 0; this.pendingAt = -Infinity; this.days = {}; this.prompts = 0; this.turns = 0; }
  start(ts, id) {
    if (!Number.isFinite(ts)) return;
    this.current = { id, start: ts, last: ts, ms: 0, prompts: ts - this.pendingAt >= 0 && ts - this.pendingAt <= 60_000 ? this.pendingUsers : 0 };
    this.pendingUsers = 0;
  }
  user(ts) {
    if (this.current) this.current.prompts++;
    else { this.pendingUsers = ts - this.pendingAt <= 60_000 ? this.pendingUsers + 1 : 1; this.pendingAt = ts; }
  }
  output(ts) {
    const turn = this.current;
    if (!turn || !Number.isFinite(ts) || ts <= turn.last) return;
    const gap = ts - turn.last;
    if (gap <= 30 * 60_000) turn.ms += gap;
    turn.last = ts;
  }
  complete(ts, id) {
    const turn = this.current;
    if (!turn || (turn.id && id && turn.id !== id) || !Number.isFinite(ts) || ts < turn.last) return;
    this.output(ts);
    this.current = null;
    if (!turn.prompts || new Date(turn.start).getUTCFullYear() !== this.year) return;
    const day = new Date(turn.start).toISOString().slice(0, 10);
    this.days[day] = (this.days[day] || 0) + turn.ms / 3_600_000;
    this.prompts += turn.prompts;
    this.turns++;
  }
}

export function estimateUsage({ days = {}, timedPrompts = 0, prompts = 0, turns = 0 } = {}) {
  const values = Object.values(days).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const coverage = prompts > 0 && Number.isFinite(timedPrompts / prompts) ? Math.max(0, Math.min(1, timedPrompts / prompts)) : 0;
  const meta = { benchmark: BENCHMARK, days: values.length, timingCoverage: coverage, turns };
  if (values.length < 7 || coverage < 0.8) {
    return { ...meta, status: 'unavailable', topPct: null, reason: 'Requires at least 7 timed active days and completed-turn timings for 80% of non-batch recorded prompts.' };
  }
  const middle = Math.floor(values.length / 2);
  const medianHours = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  const band = BENCHMARK.bands.filter(band => medianHours >= band.hours).at(-1);
  return {
    ...meta, status: band ? 'estimated' : 'below-band', topPct: band?.topPct ?? null,
    medianHours: Math.round(medianHours * 100) / 100,
    label: band ? `Estimated top ${band.topPct}%` : 'No top-user band reached',
    metric: 'median recorded daily interactive-turn runtime (UTC)',
    limitation: 'Local timing proxy and approximate chart thresholds. Historical organizational cohort; not a live global ranking or a productivity measure.',
  };
}
