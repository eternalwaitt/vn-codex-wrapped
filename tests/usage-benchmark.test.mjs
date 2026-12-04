import test from 'node:test';
import assert from 'node:assert/strict';
import { BENCHMARK, TurnRuntime, estimateUsage } from '../scripts/usage-benchmark.mjs';

const day = Date.parse('2026-06-01T12:00:00Z');
const minute = 60_000;
const days = hours => Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`2026-06-0${i + 1}`, hours]));
const estimate = hours => estimateUsage({ days: days(hours), timedPrompts: 7, prompts: 7, turns: 7 });
test('only conservative reference bands are used, without extrapolating an extreme percentile', () => {
  assert.equal(estimate(0.1).status, 'below-band');
  for (const band of BENCHMARK.bands) {
    assert.equal(estimate(band.hours).topPct, band.topPct);
    assert.notEqual(estimate(band.hours - 0.001).topPct, band.topPct);
  }
  assert.equal(estimate(500).topPct, 1);
  assert.match(estimate(3).label, /^Estimated top/);
  assert.equal(estimate(3).benchmark.snapshot, '2026-06-11');
});
test('missing timing coverage withholds the percentage', () => {
  assert.equal(estimateUsage().topPct, null);
  assert.equal(estimateUsage({ days: days(3), timedPrompts: 7, prompts: 100 }).status, 'unavailable');
  assert.equal(estimateUsage({ days: { '2026-06-01': 100 }, timedPrompts: 1, prompts: 1 }).status, 'unavailable');
});
test('the comparison uses median active-day runtime rather than a single exceptional day', () => {
  const result = estimateUsage({ days: { ...days(1), '2026-06-08': 100 }, timedPrompts: 8, prompts: 8 });
  assert.equal(result.medianHours, 1);
  assert.equal(result.topPct, 50);
});
test('only completed interactive turns contribute; long gaps are removed entirely', () => {
  const t = new TurnRuntime(2026);
  t.start(day, 'a'); t.user(day); t.output(day + 10 * minute);
  t.output(day + 60 * minute); // 50-minute gap is not charged as runtime.
  t.complete(day + 70 * minute, 'a');
  assert.ok(Math.abs(t.days['2026-06-01'] - 1 / 3) < 1e-9);
  t.start(day + 100 * minute, 'b'); t.user(day + 100 * minute); t.output(day + 110 * minute);
  assert.equal(t.turns, 1); // unfinished turn stays out
  assert.equal(t.prompts, 1);
});
test('noninteractive turns and unpaired completion events do not add runtime', () => {
  const t = new TurnRuntime(2026);
  t.complete(day, 'missing');
  t.start(day, 'batch'); t.complete(day + minute, 'batch');
  assert.deepEqual(t.days, {});
});
test('UTC start day owns a turn crossing midnight, including a year boundary', () => {
  const t = new TurnRuntime(2026), start = Date.parse('2026-12-31T23:50:00Z');
  t.start(start, 'a'); t.user(start); t.complete(start + 20 * minute, 'a');
  assert.equal(t.days['2026-12-31'], 1 / 3);
  const other = new TurnRuntime(2027);
  other.start(start, 'a'); other.user(start); other.complete(start + 20 * minute, 'a');
  assert.deepEqual(other.days, {});
});
test('turn IDs prevent mismatched completion and old untimed prompts stay uncovered', () => {
  const t = new TurnRuntime(2026);
  t.user(day - 100 * minute);
  t.start(day, 'a'); t.complete(day + minute, 'other');
  assert.equal(t.turns, 0);
  t.complete(day + 2 * minute, 'a');
  assert.equal(t.turns, 0);
  t.user(day + 3 * minute); t.start(day + 3 * minute, 'b'); t.complete(day + 4 * minute, 'b');
  assert.equal(t.turns, 1);
});
