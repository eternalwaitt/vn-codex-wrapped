// Mid-October weekly developer token quantiles from Jellyfish's November 2026 report.
// https://jellyfish.co/ai-engineering-trends/#roi
// Chart data: https://public.flourish.studio/visualisation/30877789/
const benchmark = {
  name: 'Jellyfish AI Engineering Trends, November 2026',
  cohort: 'engineers using Claude Code, Cursor, Codex, or GitHub Copilot CLI',
  p50WeeklyTokens: 55_195_184,
  p90WeeklyTokens: 445_159_943,
  assumedActiveDaysPerWeek: 5,
};
const p90Z = 1.2815515655;

function normalUpperTail(z) {
  const t = 1 / (1 + .2316419 * Math.abs(z));
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  const tail = density * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z < 0 ? 1 - tail : tail;
}

export function estimateTokenPlacement(totalTokens, tokenDays) {
  if (!(totalTokens > 0) || !(tokenDays > 0)) return null;
  const tokensPerActiveDay = totalTokens / tokenDays;
  const benchmarkDailyMedian = benchmark.p50WeeklyTokens / benchmark.assumedActiveDaysPerWeek;
  const spread = Math.log(benchmark.p90WeeklyTokens / benchmark.p50WeeklyTokens) / p90Z;
  const z = Math.log(tokensPerActiveDay / benchmarkDailyMedian) / spread;
  const estimate = normalUpperTail(z) * 100;
  return {
    estimatedTopPct: estimate,
    totalTokens,
    tokenDays,
    tokensPerActiveDay: Math.round(tokensPerActiveDay),
    benchmark,
  };
}
