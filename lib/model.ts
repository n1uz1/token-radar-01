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

type ProtocolFields = Omit<SnapshotProtocol, 'gecko_id' | 'symbol'>;
export type LiveRow = ProtocolFields & { mcap_usd: number };

export interface BoardRow extends ProtocolFields {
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

export interface Board {
  rows: BoardRow[];
  watchlist_covered: number;
  early_size: number;
  live: LiveRow[];
}

export interface AgeBucket {
  label: string;
  min_days: number | null;
  max_days: number | null;
  traded: number;
  pre_token: number;
  launch_odds: number;
}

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

export const MODEL_VERSION = 'v2';

const EARLY_LIMIT = 160;
const CATEGORY_PRIOR = 5;
const AGE_PRIOR = 5;
const BASELINE_SHARE = 0.25;
const DAY_MS = 86_400_000;

const AGE_BANDS = [
  { label: '0–180 days', min_days: 0, max_days: 180 },
  { label: '181–365 days', min_days: 181, max_days: 365 },
  { label: '366–730 days', min_days: 366, max_days: 730 },
  { label: '731–1095 days', min_days: 731, max_days: 1095 },
  { label: '1096+ days', min_days: 1096, max_days: null },
  { label: 'unknown', min_days: null, max_days: null },
];

export const FARM_ASSUMPTIONS: FarmAssumptions = {
  label: 'Illustrative gas, carrying cost and time assumptions.',
  gas_usd_per_transaction: { ethereum: 20, bitcoin: 10, other: 2 },
  transaction_min: 4,
  transaction_max: 6,
  deposit_tiers_usd: [100, 1000, 10000],
  annual_capital_cost: 0.05,
  time_cost_usd_per_hour: 25,
  setup_minutes: 15,
  minutes_per_transaction: 5,
  review_minutes: 15,
  illustrative_airdrop_share: 0.0001,
};

// The entry point serializes this object after buildBoard populates it.
export const MODEL: ModelSummary = {
  fitted_a: 0,
  fitted_b: 0,
  n_traded: 0,
  r2: 0,
  category_multipliers: {},
  age_buckets: [],
  validation: null,
  validation_method: 'Two FNV-1a slug-hash folds. Each OLS curve is fitted on the opposite fold. '
    + 'Combined metrics pool the held-out log market-cap predictions for the size curve '
    + 'and the TVL × 0.25 baseline. Age odds measure token prevalence in the snapshot.',
  farm_assumptions: FARM_ASSUMPTIONS,
};

type Point = { x: number; y: number };
type Fit = { a: number; b: number };

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const lower = Math.floor((ordered.length - 1) / 2);
  const upper = Math.floor(ordered.length / 2);
  return (ordered[lower] + ordered[upper]) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fitOls(points: Point[]): Fit {
  const xMean = mean(points.map(({ x }) => x));
  const yMean = mean(points.map(({ y }) => y));
  let variance = 0;
  let covariance = 0;

  for (const { x, y } of points) {
    variance += (x - xMean) ** 2;
    covariance += (x - xMean) * (y - yMean);
  }

  const b = variance > 0 ? covariance / variance : 0;
  return { a: yMean - b * xMean, b };
}

function score(actual: number[], predictions: number[]) {
  const average = mean(actual);
  const errors = actual.map((y, index) => y - predictions[index]);
  const total = actual.reduce((sum, y) => sum + (y - average) ** 2, 0);
  const residual = errors.reduce((sum, error) => sum + error ** 2, 0);
  return {
    median_abs_log_error: median(errors.map(Math.abs)),
    r2: total > 0 ? 1 - residual / total : 0,
  };
}

function slugFold(slug: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < slug.length; index++) {
    hash = Math.imul(hash ^ slug.charCodeAt(index), 0x01000193);
  }
  return hash & 1;
}

function crossValidate(traded: (Point & { slug: string })[]): ModelSummary['validation'] {
  const foldPoints: [Point[], Point[]] = [[], []];
  for (const point of traded) foldPoints[slugFold(point.slug)].push(point);
  if (foldPoints.some((fold) => fold.length < 2)) return null;

  const pooledActual: number[] = [];
  const pooledFitted: number[] = [];
  const pooledBaseline: number[] = [];
  const halves = foldPoints.map((test, testHalf) => {
    const trainHalf = 1 - testHalf;
    const train = foldPoints[trainHalf];
    const fit = fitOls(train);
    const actual = test.map(({ y }) => y);
    const fitted = test.map(({ x }) => fit.a + fit.b * x);
    const baseline = test.map(({ x }) => x + Math.log(BASELINE_SHARE));
    const baselineScore = score(actual, baseline);

    pooledActual.push(...actual);
    pooledFitted.push(...fitted);
    pooledBaseline.push(...baseline);

    return {
      training_half: trainHalf,
      test_half: testHalf,
      n_train: train.length,
      n_test: test.length,
      fitted_a: fit.a,
      fitted_b: fit.b,
      ...score(actual, fitted),
      baseline_median_abs_log_error: baselineScore.median_abs_log_error,
      baseline_r2: baselineScore.r2,
    };
  });

  const fitted = score(pooledActual, pooledFitted);
  const baseline = score(pooledActual, pooledBaseline);
  return {
    halves,
    combined_median_abs_log_error: fitted.median_abs_log_error,
    combined_r2: fitted.r2,
    baseline_median_abs_log_error: baseline.median_abs_log_error,
    baseline_r2: baseline.r2,
    n_traded: traded.length,
  };
}

function categoryMultipliers(points: (Point & { category: string })[], fit: Fit) {
  const categories = new Map<string, number[]>();
  for (const { x, y, category } of points) {
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category)!.push(y - (fit.a + fit.b * x));
  }

  return Object.fromEntries(Array.from(categories, ([category, residuals]): [string, number] => {
    const n = residuals.length;
    const adjustment = n < 3 ? 0 : median(residuals) * n / (n + CATEGORY_PRIOR);
    return [category, Math.exp(clamp(adjustment, -0.7, 0.7))];
  }));
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const elapsed = Date.parse(asOf) - Date.parse(listedAt);
  return Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed / DAY_MS)) : null;
}

function ageBand(days: number | null): number {
  if (days === null) return AGE_BANDS.length - 1;
  return AGE_BANDS.findIndex(({ max_days }) => max_days === null || days <= max_days);
}

function isTraded(protocol: SnapshotProtocol): protocol is SnapshotProtocol & { mcap_usd: number } {
  return protocol.mcap_usd !== null && Number.isFinite(protocol.mcap_usd) && protocol.mcap_usd > 0;
}

function ageOdds(protocols: SnapshotProtocol[], asOf: string): AgeBucket[] {
  const buckets = AGE_BANDS.map((band) => ({ ...band, traded: 0, pre_token: 0 }));
  for (const protocol of protocols) {
    const bucket = buckets[ageBand(ageDays(asOf, protocol.listed_at))];
    // Recorded nonpositive market caps are excluded from both counts.
    if (isTraded(protocol)) bucket.traded++;
    else if (protocol.mcap_usd === null) bucket.pre_token++;
  }

  return buckets.map((bucket) => ({
    ...bucket,
    launch_odds: clamp(
      (bucket.traded + AGE_PRIOR) / (bucket.traded + bucket.pre_token + 2 * AGE_PRIOR),
      0.02,
      0.95,
    ),
  }));
}

const actions: [RegExp, string][] = [
  [/lend|borrow/i, 'supply assets to a lending market'],
  [/derivative|perpetual|option/i, 'open a small position within your risk limit'],
  [/dex|exchange/i, 'provide liquidity to a pool'],
  [/bridge/i, 'bridge a supported asset'],
  [/restak/i, 'restake a supported asset'],
  [/staking/i, 'stake a supported asset'],
  [/yield|farm|vault|liquidity manager/i, 'deposit into a vault or strategy'],
  [/stable/i, 'mint or acquire a supported stable asset'],
  [/launchpad/i, 'join an eligible launch allocation'],
  [/insurance/i, 'buy cover for an existing position'],
  [/prediction/i, 'take a small position on a market'],
  [/rwa/i, 'use a supported tokenized asset'],
  [/payment/i, 'make a supported payment'],
];

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function farmPlan(protocol: ProtocolFields, days: number | null, implied: number) {
  const assumptions = FARM_ASSUMPTIONS;
  const tier = protocol.tvl_usd < 100_000_000 ? 0 : protocol.tvl_usd < 1_000_000_000 ? 1 : 2;
  const deposit = assumptions.deposit_tiers_usd[tier];
  const chain = protocol.chains[0];
  const chainKey = chain?.toLowerCase();
  const gasRates = assumptions.gas_usd_per_transaction;
  const gas = chainKey === 'ethereum' || chainKey === 'bitcoin' ? gasRates[chainKey] : gasRates.other;
  const holdDays = days === null || days <= 180 ? 60 : days <= 365 ? 45 : 30;
  const repeats = Math.round(holdDays / 15);
  const transactions = repeats + 2;
  const gasCost = transactions * gas;
  const carryingCost = Math.round(deposit * assumptions.annual_capital_cost * holdDays / 365 * 100) / 100;
  const cost = gasCost + carryingCost;
  const share = cost / implied;
  const minutes = assumptions.setup_minutes + transactions * assumptions.minutes_per_transaction
    + assumptions.review_minutes;
  const hours = minutes / 60;
  const netPerHour = (implied * assumptions.illustrative_airdrop_share - cost) / hours
    - assumptions.time_cost_usd_per_hour;
  const action = actions.find(([pattern]) => pattern.test(protocol.category))?.[1]
    ?? 'use a supported deposit or liquidity feature';

  return {
    farm_cost_usd: cost,
    breakeven_share: share,
    farm_steps: [
      `Set up a separate wallet and verify ${protocol.name}'s official app, supported assets and withdrawal terms. Allow ${assumptions.setup_minutes} minutes for setup.`,
      `On ${chain ?? 'a verified supported chain'}, ${action} using ${usd.format(deposit)} of principal. Budget ${usd.format(gas)} and ${assumptions.minutes_per_transaction} minutes for the entry transaction.`,
      `Spread ${repeats} supported follow-up transactions across the holding period. Budget ${usd.format(repeats * gas)} in gas and ${repeats * assumptions.minutes_per_transaction} minutes for them.`,
      `Review exposure and withdrawal access during the ${holdDays}-day hold. At ${assumptions.annual_capital_cost * 100}% annual carrying cost, budget ${usd.format(carryingCost)} for tying up the principal.`,
      `Budget ${usd.format(gas)} and ${assumptions.minutes_per_transaction} minutes for the exit. Allow ${assumptions.review_minutes} minutes to log transactions and review announcements. Verify any claim link with the protocol and price claim gas separately.`,
      `Budget ${usd.format(cost)} before labor for ${transactions} transactions and carrying cost. Break-even is ${(share * 100).toFixed(4)}% of implied value. A hypothetical ${(assumptions.illustrative_airdrop_share * 100).toFixed(2)}% share gives ${usd.format(netPerHour)} per active hour after ${usd.format(assumptions.time_cost_usd_per_hour)}/hour labor across ${minutes} minutes.`,
    ],
  };
}

export function impliedOf(tvl: number, category: number, odds: number, a: number, b: number): number {
  return Math.exp(a + b * Math.log(tvl)) * category * odds;
}

function boardFields({ slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at }: SnapshotProtocol) {
  return { slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at };
}

function bySize(a: Pick<SnapshotProtocol, 'tvl_usd' | 'slug'>, b: typeof a): number {
  return b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug);
}

export function buildBoard(
  protocols: SnapshotProtocol[],
  watchlist: string[],
  asOf: string,
  floorUsd: number,
): Board {
  const hasTvl = (protocol: SnapshotProtocol) => Number.isFinite(protocol.tvl_usd) && protocol.tvl_usd > 0;
  const traded = protocols.filter(isTraded);
  const points = traded.filter(hasTvl).map((protocol) => ({
    slug: protocol.slug,
    category: protocol.category,
    x: Math.log(protocol.tvl_usd),
    y: Math.log(protocol.mcap_usd),
  }));
  const fit = fitOls(points);
  const multipliers = categoryMultipliers(points, fit);
  const buckets = ageOdds(protocols, asOf);

  Object.assign(MODEL, {
    fitted_a: fit.a,
    fitted_b: fit.b,
    n_traded: points.length,
    r2: points.length ? score(points.map(({ y }) => y), points.map(({ x }) => fit.a + fit.b * x)).r2 : 0,
    category_multipliers: multipliers,
    age_buckets: buckets,
    validation: crossValidate(points),
  });

  const onWatchlist = new Set(watchlist);
  const preToken = protocols.filter((protocol) => protocol.mcap_usd === null && hasTvl(protocol));
  const watchRows = preToken.filter(({ slug }) => onWatchlist.has(slug));
  const early = preToken
    .filter(({ slug, tvl_usd }) => !onWatchlist.has(slug) && tvl_usd < floorUsd)
    .sort(bySize)
    .slice(0, EARLY_LIMIT);

  const rows = [...watchRows, ...early].map((protocol) => {
    const days = ageDays(asOf, protocol.listed_at);
    const bucket = buckets[ageBand(days)];
    const multiplier = Object.hasOwn(multipliers, protocol.category) ? multipliers[protocol.category] : 1;
    const implied = Math.max(1, Math.round(impliedOf(protocol.tvl_usd, multiplier, bucket.launch_odds, fit.a, fit.b)));
    return {
      ...boardFields(protocol),
      age_days: days,
      age_bucket: bucket.label,
      implied_value_usd: implied,
      base_value_usd: Math.exp(fit.a + fit.b * Math.log(protocol.tvl_usd)),
      category_multiplier: multiplier,
      launch_odds: bucket.launch_odds,
      expected_value_usd: implied,
      ...farmPlan(protocol, days, implied),
    };
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || bySize(a, b))
    .map((row, index) => ({ ...row, rank: index + 1 }));

  const live = traded
    .sort((a, b) => b.mcap_usd - a.mcap_usd || bySize(a, b))
    .map((protocol) => ({ ...boardFields(protocol), mcap_usd: protocol.mcap_usd }));

  return { rows, watchlist_covered: watchRows.length, early_size: early.length, live };
}
