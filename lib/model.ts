// Token Radar — the value model (v2, fitted at runtime).
//
// Everything here is computed from the sealed snapshot itself. No protocol
// name is special-cased, no row is hand-picked, and no number is tuned by
// hand: the size curve is an OLS fit of log market cap on log TVL over the
// traded protocols in the snapshot, the category adjustments are shrunk
// median residuals from that same fit, and the launch odds are the traded
// share of each age bucket in the snapshot. A deterministic two-fold
// held-out check (split by a hash of the slug, so it is the same every run)
// measures whether the fitted curve actually beats the old flat
// TVL x 0.25 baseline out of sample, and the result is serialized with the
// model so the dashboard can show it.
//
// The dashboard recomputes every row from these same constants, so the
// numbers on the page and the numbers in board.json always agree.

/** One protocol as the sealed snapshot records it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The cost assumptions behind every farm plan. All illustrative. */
export interface FarmAssumptions {
  label: string;
  gas_usd_per_transaction: { ethereum: number; bitcoin: number; other: number };
  transaction_min: number;
  transaction_max: number;
  deposit_tiers_usd: number[];
  annual_capital_cost: number;
  time_cost_usd_per_hour: number;
  setup_minutes: number;
  minutes_per_transaction: number;
  review_minutes: number;
  illustrative_airdrop_share: number;
}

/** One age bucket with the traded share that becomes its launch odds. */
export interface AgeBucket {
  label: string;
  min_days: number | null;
  max_days: number | null;
  traded: number;
  pre_token: number;
  launch_odds: number;
}

/** One held-out fold: fit on one half, score on the other. */
export interface ValidationHalf {
  training_half: number;
  test_half: number;
  n_train: number;
  n_test: number;
  fitted_a: number;
  fitted_b: number;
  median_abs_log_error: number;
  r2: number;
  baseline_median_abs_log_error: number;
  baseline_r2: number;
}

/** The fitted model, serialized into board.json / data.js for the page. */
export interface ModelSummary {
  fitted_a: number;
  fitted_b: number;
  n_traded: number;
  r2: number;
  category_multipliers: Record<string, number>;
  age_buckets: AgeBucket[];
  validation: {
    halves: ValidationHalf[];
    combined_median_abs_log_error: number;
    combined_r2: number;
    baseline_median_abs_log_error: number;
    baseline_r2: number;
    n_traded: number;
  } | null;
  validation_method: string;
  farm_assumptions: FarmAssumptions;
}

/** One ranked pre-token row on the board. */
export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  age_bucket: string;
  rank: number;
  implied_value_usd: number;
  base_value_usd: number;
  category_multiplier: number;
  launch_odds: number;
  expected_value_usd: number;
  farm_cost_usd: number;
  breakeven_share: number;
  farm_steps: string[];
}

/** One protocol whose token already trades, set aside from the ranking. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number;
  listed_at: string | null;
}

/** What buildBoard returns: the ranked board and the live list. */
export interface Board {
  rows: BoardRow[];
  watchlist_covered: number;
  early_size: number;
  live: LiveRow[];
}

export const MODEL_VERSION = 'v2';

/** The assumptions every farm plan is costed with. */
export const FARM_ASSUMPTIONS: FarmAssumptions = {
  label: 'Illustrative assumptions; not measured fees, rewards or eligibility.',
  gas_usd_per_transaction: { ethereum: 20, bitcoin: 10, other: 2 },
  transaction_min: 3,
  transaction_max: 6,
  deposit_tiers_usd: [100, 1000, 10000],
  annual_capital_cost: 0.05,
  time_cost_usd_per_hour: 25,
  setup_minutes: 15,
  minutes_per_transaction: 5,
  review_minutes: 15,
  illustrative_airdrop_share: 0.0001,
};

/**
 * The model summary. It starts empty and buildBoard fills it in from the
 * snapshot before main.ts serializes it, so the constants in board.json are
 * always the constants the board was actually ranked with.
 */
export const MODEL: ModelSummary = {
  fitted_a: 0,
  fitted_b: 0,
  n_traded: 0,
  r2: 0,
  category_multipliers: {},
  age_buckets: [],
  validation: null,
  validation_method:
    'FNV-1a slug parity; two opposite held-out folds. Predict log market cap ' +
    'with training-only OLS. Compare with log(TVL x 0.25). R2 is on log market ' +
    'cap; combined R2 uses all out-of-fold predictions. Category adjustments ' +
    'and age prevalence are excluded from this OLS diagnostic. Age prevalence ' +
    'is cross-sectional token status, not a calibrated future launch probability.',
  farm_assumptions: FARM_ASSUMPTIONS,
};

/** Age buckets, in days since listing. The last one is "no listing date". */
const AGE_BUCKETS: { label: string; min: number | null; max: number | null }[] = [
  { label: '0\u2013180 days', min: 0, max: 180 },
  { label: '181\u2013365 days', min: 181, max: 365 },
  { label: '366\u2013730 days', min: 366, max: 730 },
  { label: '731\u20131095 days', min: 731, max: 1095 },
  { label: '1096+ days', min: 1096, max: null },
  { label: 'unknown', min: null, max: null },
];

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Whole days between the snapshot date and a listing date, or null. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (Number.isNaN(listed) || Number.isNaN(ref)) return null;
  const days = Math.floor((ref - listed) / 86_400_000);
  return days < 0 ? 0 : days;
}

function bucketIndex(days: number | null): number {
  if (days === null) return 5;
  for (let i = 0; i < 5; i++) {
    const bucket = AGE_BUCKETS[i];
    if (bucket.min !== null && days >= bucket.min && (bucket.max === null || days <= bucket.max)) {
      return i;
    }
  }
  return 5;
}

/** FNV-1a hash, used only to split traded protocols into two halves. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Ordinary least squares of y on x, plus the in-sample R2. */
function fitOls(points: { x: number; y: number }[]): { a: number; b: number; r2: number } {
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXX += p.x * p.x;
    sumXY += p.x * p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  const denom = sumXX - n * meanX * meanX;
  const b = denom === 0 ? 0 : (sumXY - n * meanX * meanY) / denom;
  const a = meanY - b * meanX;
  let ssRes = 0;
  let ssTot = 0;
  for (const p of points) {
    const predicted = a + b * p.x;
    ssRes += (p.y - predicted) ** 2;
    ssTot += (p.y - meanY) ** 2;
  }
  return { a, b, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

function r2Of(actual: number[], predicted: number[]): number {
  const mean = actual.reduce((s, v) => s + v, 0) / actual.length;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < actual.length; i++) {
    ssRes += (actual[i] - predicted[i]) ** 2;
    ssTot += (actual[i] - mean) ** 2;
  }
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

/** Traded protocols usable for fitting: a real market cap and a real TVL. */
function fittable(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter(
    (p) => typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

/**
 * Fit the size curve on the traded protocols and derive the two adjustments
 * from the same data: per-category multipliers from shrunk median residuals,
 * and per-age-bucket launch odds from the traded share of each bucket.
 */
function fitModel(
  protocols: SnapshotProtocol[],
  asOf: string,
): {
  fitted: { a: number; b: number; r2: number };
  traded: SnapshotProtocol[];
  multipliers: Record<string, number>;
  buckets: AgeBucket[];
} {
  const traded = fittable(protocols);
  const points = traded.map((p) => ({ x: Math.log(p.tvl_usd), y: Math.log(p.mcap_usd!) }));
  const fitted = fitOls(points);

  // Category adjustment: the median residual of the category's traded
  // protocols, shrunk toward zero by n / (n + 5) so a thin category cannot
  // swing the board, then clamped to +/-0.7 in log space. Fewer than three
  // traded protocols in a category means no adjustment at all.
  const residualsByCategory = new Map<string, number[]>();
  for (const p of traded) {
    const residual = Math.log(p.mcap_usd!) - (fitted.a + fitted.b * Math.log(p.tvl_usd));
    const list = residualsByCategory.get(p.category) ?? [];
    list.push(residual);
    residualsByCategory.set(p.category, list);
  }
  const multipliers: Record<string, number> = {};
  for (const [category, residuals] of residualsByCategory) {
    if (residuals.length < 3) {
      multipliers[category] = 1;
      continue;
    }
    const shrunk = median(residuals) * (residuals.length / (residuals.length + 5));
    multipliers[category] = Math.exp(clamp(shrunk, -0.7, 0.7));
  }

  // Launch odds: the traded fraction of each age bucket, smoothed with five
  // traded and five pre-token pseudo-counts so a small bucket cannot claim
  // odds of zero or one, then clamped to [0.02, 0.95]. This is the share of
  // protocols in the bucket that already have a token — a description of the
  // snapshot, not a forecast of any one protocol launching.
  const counts = AGE_BUCKETS.map(() => ({ traded: 0, pre: 0 }));
  for (const p of protocols) {
    const bucket = counts[bucketIndex(ageDays(asOf, p.listed_at))];
    if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) bucket.traded += 1;
    else if (p.mcap_usd === null) bucket.pre += 1;
  }
  const buckets: AgeBucket[] = AGE_BUCKETS.map((def, i) => {
    const odds = clamp(
      (counts[i].traded + 5) / (counts[i].traded + counts[i].pre + 10),
      0.02,
      0.95,
    );
    return {
      label: def.label,
      min_days: def.min,
      max_days: def.max,
      traded: counts[i].traded,
      pre_token: counts[i].pre,
      launch_odds: odds,
    };
  });

  return { fitted, traded, multipliers, buckets };
}

/**
 * Held-out check: split the traded protocols into two halves by slug hash,
 * fit on one half and score on the other, both ways round. The baseline is
 * the old flat rule, log(TVL x 0.25). The combined numbers pool every
 * out-of-fold prediction, so no protocol is ever scored by a fit that saw it.
 */
function validate(traded: SnapshotProtocol[]): ModelSummary['validation'] {
  const halves: ValidationHalf[] = [];
  const pooledActual: number[] = [];
  const pooledPredicted: number[] = [];
  const pooledBaseline: number[] = [];
  for (let trainHalf = 0; trainHalf < 2; trainHalf++) {
    const train = traded.filter((p) => fnv1a(p.slug) % 2 === trainHalf);
    const test = traded.filter((p) => fnv1a(p.slug) % 2 === 1 - trainHalf);
    if (train.length < 5 || test.length < 5) return null;
    const fit = fitOls(
      train.map((p) => ({ x: Math.log(p.tvl_usd), y: Math.log(p.mcap_usd!) })),
    );
    const actual: number[] = [];
    const predicted: number[] = [];
    const baseline: number[] = [];
    const errors: number[] = [];
    const baselineErrors: number[] = [];
    for (const p of test) {
      const y = Math.log(p.mcap_usd!);
      const guess = fit.a + fit.b * Math.log(p.tvl_usd);
      const base = Math.log(p.tvl_usd * 0.25);
      actual.push(y);
      predicted.push(guess);
      baseline.push(base);
      errors.push(Math.abs(y - guess));
      baselineErrors.push(Math.abs(y - base));
      pooledActual.push(y);
      pooledPredicted.push(guess);
      pooledBaseline.push(base);
    }
    halves.push({
      training_half: trainHalf,
      test_half: 1 - trainHalf,
      n_train: train.length,
      n_test: test.length,
      fitted_a: fit.a,
      fitted_b: fit.b,
      median_abs_log_error: median(errors),
      r2: r2Of(actual, predicted),
      baseline_median_abs_log_error: median(baselineErrors),
      baseline_r2: r2Of(actual, baseline),
    });
  }
  const pooledErrors = pooledActual.map((y, i) => Math.abs(y - pooledPredicted[i]));
  const pooledBaselineErrors = pooledActual.map((y, i) => Math.abs(y - pooledBaseline[i]));
  return {
    halves,
    combined_median_abs_log_error: median(pooledErrors),
    combined_r2: r2Of(pooledActual, pooledPredicted),
    baseline_median_abs_log_error: median(pooledBaselineErrors),
    baseline_r2: r2Of(pooledActual, pooledBaseline),
    n_traded: traded.length,
  };
}

/** The verb a farm plan uses for a category's core on-chain action. */
function categoryAction(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('lending') || lower.includes('borrow')) return 'supply assets to lend';
  if (lower.includes('dex') || lower.includes('exchange')) return 'provide liquidity to a pool';
  if (lower.includes('bridge')) return 'bridge assets across chains';
  if (lower.includes('liquid staking') || lower.includes('staking')) return 'stake through the protocol';
  if (lower.includes('restak')) return 'restake through the protocol';
  if (lower.includes('derivative') || lower.includes('perpetual') || lower.includes('options'))
    return 'open a small hedged position';
  if (lower.includes('yield') || lower.includes('farm') || lower.includes('vault'))
    return 'deposit into a vault';
  if (lower.includes('stable')) return 'mint or hold the stable asset';
  if (lower.includes('launchpad')) return 'join a launch allocation';
  if (lower.includes('insurance')) return 'buy cover for a position';
  if (lower.includes('prediction')) return 'take a small position on a market';
  if (lower.includes('rwa')) return 'hold a tokenized real-world asset';
  if (lower.includes('payment')) return 'pay with the protocol';
  return 'use the protocol\u2019s core feature';
}

/** Pick the deposit tier a protocol's size calls for. */
function depositTier(tvlUsd: number): number {
  const tiers = FARM_ASSUMPTIONS.deposit_tiers_usd;
  if (tvlUsd < 100_000_000) return tiers[0];
  if (tvlUsd < 1_000_000_000) return tiers[1];
  return tiers[2];
}

/** Gas for one transaction, from the cheapest chain the protocol runs on. */
function gasPerTx(chains: string[]): number {
  const gas = FARM_ASSUMPTIONS.gas_usd_per_transaction;
  if (chains.includes('Ethereum')) return gas.ethereum;
  if (chains.includes('Bitcoin')) return gas.bitcoin;
  return gas.other;
}

/**
 * A six-step farm plan derived only from the protocol's own record: its
 * category, its chains, its TVL and its age. Every step carries its cost
 * and its time, and the last step states the break-even share of the implied
 * value, so the reader can see at a glance whether the plan is worth the
 * effort. Costs are the stated assumptions, never measured fees.
 */
function farmPlan(row: {
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  age_days: number | null;
  implied_value_usd: number;
}): { steps: string[]; cost_usd: number; breakeven_share: number } {
  const deposit = depositTier(row.tvl_usd);
  const gas = gasPerTx(row.chains);
  const txCount = clamp(
    FARM_ASSUMPTIONS.transaction_min + (row.chains.length > 2 ? 1 : 0) + (row.tvl_usd >= 1_000_000_000 ? 1 : 0),
    FARM_ASSUMPTIONS.transaction_min,
    FARM_ASSUMPTIONS.transaction_max,
  );
  const gasCost = txCount * gas;
  const holdDays = row.age_days === null || row.age_days < 180 ? 60 : row.age_days < 365 ? 45 : 30;
  const capitalCost = (deposit * FARM_ASSUMPTIONS.annual_capital_cost * holdDays) / 365;
  const totalCost = gasCost + capitalCost;
  const activeMinutes =
    FARM_ASSUMPTIONS.setup_minutes +
    txCount * FARM_ASSUMPTIONS.minutes_per_transaction +
    FARM_ASSUMPTIONS.review_minutes;
  const activeHours = activeMinutes / 60;
  const timeCost = activeHours * FARM_ASSUMPTIONS.time_cost_usd_per_hour;
  const breakeven = totalCost / row.implied_value_usd;
  const illustrativeValue = row.implied_value_usd * FARM_ASSUMPTIONS.illustrative_airdrop_share;
  const netPerHour = (illustrativeValue - totalCost - timeCost) / activeHours;
  const primaryChain = row.chains[0] ?? 'its main chain';
  const money = (n: number): string =>
    n >= 1000 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`;
  const pct = (n: number): string => `${(n * 100).toFixed(4)}%`;

  const steps = [
    `Check ${row.name} on its official site first: which assets and actions it supports, who can take part, and how withdrawals work. Use a fresh wallet and keep its seed offline. Cost: planning only. Time: ${FARM_ASSUMPTIONS.setup_minutes} minutes.`,
    `On ${primaryChain}, ${categoryAction(row.category)} with ${money(deposit)} of capital. Only use actions the protocol itself lists as supported. Cost: ${money(deposit)} deposit; the principal is recoverable in principle but can be lost. Time: inside the transaction budget below.`,
    `Do one qualifying action a week while the position is open, and nothing the protocol does not support. Cost: ${money(gasCost)} gas for ${txCount} transactions at ${money(gas)} each. Time: ${FARM_ASSUMPTIONS.minutes_per_transaction} minutes per transaction.`,
    `Hold the position for ${holdDays} days and check exposure and withdrawal access along the way. Holding alone does not prove eligibility for anything. Cost: ${money(capitalCost)} at a ${Math.round(FARM_ASSUMPTIONS.annual_capital_cost * 100)}% annual capital cost. Time: ${holdDays} calendar days.`,
    `Keep a log of every transaction, then read the protocol's own announcements before claiming anything. Claim only through a link the protocol itself publishes. Cost: inside the time budget. Time: ${FARM_ASSUMPTIONS.review_minutes} minutes of review; ${activeHours.toFixed(2)} active hours in total.`,
    `Verdict: break-even is ${pct(breakeven)} of the implied value, and the plan costs ${money(totalCost)} before time. At a hypothetical ${pct(FARM_ASSUMPTIONS.illustrative_airdrop_share)} share the net value is ${money(netPerHour)} per active hour after a ${money(FARM_ASSUMPTIONS.time_cost_usd_per_hour)}/hour time cost. That share is an illustration, not a promised allocation. Cost: assumptions, not measured fees. Time: ${activeHours.toFixed(2)} active hours.`,
  ];
  return { steps, cost_usd: totalCost, breakeven_share: breakeven };
}

/** The implied value of one protocol under a fitted model, before rounding. */
export function impliedOf(
  tvlUsd: number,
  categoryMultiplier: number,
  launchOdds: number,
  fittedA: number,
  fittedB: number,
): number {
  return Math.exp(fittedA + fittedB * Math.log(tvlUsd)) * categoryMultiplier * launchOdds;
}

/**
 * Build the board from a snapshot: every watchlist protocol, plus the 160
 * largest early pre-token protocols below the floor, ranked by implied
 * value. Protocols whose token already trades are set aside in the live
 * list, never mixed into the ranking. The fitted model is written into the
 * exported MODEL as a side effect, so the serialized constants match the
 * board exactly.
 */
export function buildBoard(
  protocols: SnapshotProtocol[],
  watchlist: string[],
  asOf: string,
  floorUsd: number,
): Board {
  const { fitted, traded, multipliers, buckets } = fitModel(protocols, asOf);
  const validation = validate(traded);

  MODEL.fitted_a = fitted.a;
  MODEL.fitted_b = fitted.b;
  MODEL.n_traded = traded.length;
  MODEL.r2 = fitted.r2;
  MODEL.category_multipliers = multipliers;
  MODEL.age_buckets = buckets;
  MODEL.validation = validation;

  const onWatchlist = new Set(watchlist);
  const preToken = protocols.filter((p) => p.mcap_usd === null);
  const watchRows = preToken.filter((p) => onWatchlist.has(p.slug));
  const early = preToken
    .filter((p) => !onWatchlist.has(p.slug) && p.tvl_usd < floorUsd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 160);

  const scored = [...watchRows, ...early].map((p) => {
    const days = ageDays(asOf, p.listed_at);
    const bucket = buckets[bucketIndex(days)];
    const categoryMultiplier = multipliers[p.category] ?? 1;
    const base = Math.exp(fitted.a + fitted.b * Math.log(p.tvl_usd));
    const implied = Math.max(1, Math.round(base * categoryMultiplier * bucket.launch_odds));
    return { protocol: p, days, bucket, categoryMultiplier, base, implied };
  });
  // Highest implied value first; ties break by TVL, then by slug, so the
  // order is the same on every run.
  scored.sort(
    (a, b) =>
      b.implied - a.implied ||
      b.protocol.tvl_usd - a.protocol.tvl_usd ||
      a.protocol.slug.localeCompare(b.protocol.slug),
  );

  const rows: BoardRow[] = scored.map((entry, index) => {
    const p = entry.protocol;
    const plan = farmPlan({
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      age_days: entry.days,
      implied_value_usd: entry.implied,
    });
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      age_days: entry.days,
      age_bucket: entry.bucket.label,
      rank: index + 1,
      implied_value_usd: entry.implied,
      base_value_usd: entry.base,
      category_multiplier: entry.categoryMultiplier,
      launch_odds: entry.bucket.launch_odds,
      expected_value_usd: entry.implied,
      farm_cost_usd: plan.cost_usd,
      breakeven_share: plan.breakeven_share,
      farm_steps: plan.steps,
    };
  });

  const live: LiveRow[] = protocols
    .filter((p) => typeof p.mcap_usd === 'number')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd as number,
      listed_at: p.listed_at,
    }));

  return {
    rows,
    watchlist_covered: watchRows.length,
    early_size: early.length,
    live,
  };
}
