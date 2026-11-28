// Token Radar v2. All fitted quantities come from the supplied snapshot.
// Natural logarithms throughout. No network, randomness or protocol-name rules.

export const MODEL_VERSION = 'v2';

export interface ValidationHalf {
  training_half: number;
  test_half: number;
  n_train: number;
  n_test: number;
  fitted_a: number;
  fitted_b: number;
  median_abs_log_error: number;
  r2: number | null;
  baseline_median_abs_log_error: number;
  baseline_r2: number | null;
}

export interface Validation {
  halves: ValidationHalf[];
  combined_median_abs_log_error: number;
  combined_r2: number | null;
  baseline_median_abs_log_error: number;
  baseline_r2: number | null;
  n_traded: number;
}

export interface AgeBucket {
  label: string;
  traded: number;
  pre_token: number;
  launch_odds: number;
}

export interface FarmAssumptions {
  label: string;
  gas_usd_per_transaction: {
    ethereum: number;
    bitcoin: number;
    other: number;
    unknown: number;
  };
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

export interface ModelParams {
  // Retained for compatibility; these legacy knobs do not affect v2 scores.
  base_multiple: number;
  growth_floor: number;
  growth_cap: number;
  growth_weight: number;
  maturity_floor: number;
  maturity_days: number;
  maturity_range: number;
  unknown_age_days: number;
  fitted_a: number;
  fitted_b: number;
  n: number;
  r2: number | null;
  category_multipliers: Record<string, number>;
  age_buckets: AgeBucket[];
  validation: Validation | null;
  validation_method: string;
  farm_assumptions: FarmAssumptions;
}

/**
 * Assumptions, not observed fees or expected rewards. Principal is recoverable
 * capital, not an expense. Cost includes gas, capital opportunity cost and time.
 * The illustrative share is a scenario, not a prediction or allocation claim.
 */
const FARM_ASSUMPTIONS: FarmAssumptions = {
  label: 'Illustrative assumptions; not measured fees, rewards or eligibility.',
  gas_usd_per_transaction: {
    ethereum: 20,
    bitcoin: 10,
    other: 2,
    unknown: 20,
  },
  transaction_min: 3,
  transaction_max: 6,
  deposit_tiers_usd: [100, 1_000, 10_000],
  annual_capital_cost: 0.05,
  time_cost_usd_per_hour: 25,
  setup_minutes: 15,
  minutes_per_transaction: 5,
  review_minutes: 15,
  illustrative_airdrop_share: 0.0001,
};

function emptyModel(): ModelParams {
  return {
    base_multiple: 0.25,
    growth_floor: -60,
    growth_cap: 120,
    growth_weight: 0.5,
    maturity_floor: 0.6,
    maturity_days: 1095,
    maturity_range: 0.4,
    unknown_age_days: 365,
    fitted_a: 0,
    fitted_b: 0,
    n: 0,
    r2: null,
    category_multipliers: Object.create(null),
    age_buckets: [],
    validation: null,
    validation_method:
      'FNV-1a slug parity; two opposite held-out folds. Predict log market cap ' +
      'with training-only OLS. Compare with log(TVL × 0.25). R² is on log ' +
      'market cap; combined R² uses all out-of-fold predictions. Category ' +
      'adjustments and age prevalence are excluded from this OLS diagnostic. ' +
      'Age prevalence is cross-sectional token status, not a calibrated future launch probability.',
    farm_assumptions: {
      ...FARM_ASSUMPTIONS,
      gas_usd_per_transaction: { ...FARM_ASSUMPTIONS.gas_usd_per_transaction },
      deposit_tiers_usd: [...FARM_ASSUMPTIONS.deposit_tiers_usd],
    },
  };
}

/**
 * Updated in place by buildBoard so an existing main.ts importing MODEL gets
 * the fitted parameters when it subsequently serializes DATA.model.
 */
export const MODEL: ModelParams = emptyModel();

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
}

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
  rank: number;
  implied_value_usd: number;
  // Legacy fields retained; growth and the old maturity curve are inactive.
  growth_multiplier: number;
  maturity_multiplier: number;
  fitted_a: number;
  fitted_b: number;
  category_multiplier: number;
  launch_odds: number;
  expected_value_usd: number;
  farm_cost_usd: number;
  breakeven_share: number | null;
  farm_steps: string[];
}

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

export interface BoardResult {
  rows: BoardRow[];
  live: LiveRow[];
  watchlist_covered: number;
  early_size: number;
  model: ModelParams;
  validation: Validation;
}

interface Observation {
  protocol: SnapshotProtocol;
  x: number;
  y: number;
}

interface Fit {
  a: number;
  b: number;
  n: number;
  r2: number | null;
}

function compareSlug(a: { slug: string }, b: { slug: string }): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

function median(values: number[]): number {
  if (!values.length) throw new Error('Cannot compute an empty median.');
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rSquared(actual: number[], predicted: number[]): number | null {
  if (!actual.length) return null;
  const mean = actual.reduce((sum, y) => sum + y, 0) / actual.length;
  let total = 0;
  let error = 0;
  actual.forEach((y, i) => {
    total += (y - mean) ** 2;
    error += (y - predicted[i]) ** 2;
  });
  return total > 0 ? 1 - error / total : null;
}

function fitOLS(points: Observation[]): Fit {
  if (points.length < 2) throw new Error('OLS requires at least two observations.');
  const meanX = points.reduce((s, p) => s + p.x, 0) / points.length;
  const meanY = points.reduce((s, p) => s + p.y, 0) / points.length;
  let xx = 0;
  let xy = 0;
  points.forEach((p) => {
    xx += (p.x - meanX) ** 2;
    xy += (p.x - meanX) * (p.y - meanY);
  });
  // An intercept-only least-squares fit is defined for constant training TVL.
  const b = xx > 0 ? xy / xx : 0;
  const a = meanY - b * meanX;
  return {
    a,
    b,
    n: points.length,
    r2: rSquared(points.map((p) => p.y), points.map((p) => a + b * p.x)),
  };
}

function slugHalf(slug: string): number {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    hash = Math.imul(hash ^ slug.charCodeAt(i), 16777619) >>> 0;
  }
  return hash & 1;
}

function validate(points: Observation[]): Validation {
  const partitions = [
    points.filter((p) => slugHalf(p.protocol.slug) === 0),
    points.filter((p) => slugHalf(p.protocol.slug) === 1),
  ];
  if (partitions.some((part) => part.length < 2)) {
    throw new Error('Each deterministic validation half requires two traded observations.');
  }
  const actual: number[] = [];
  const predictions: number[] = [];
  const baseline: number[] = [];
  const halves: ValidationHalf[] = [];
  for (let trainingHalf = 0; trainingHalf < 2; trainingHalf++) {
    const testHalf = 1 - trainingHalf;
    const fit = fitOLS(partitions[trainingHalf]);
    const test = partitions[testHalf];
    const ys = test.map((p) => p.y);
    const fitted = test.map((p) => fit.a + fit.b * p.x);
    const flat = test.map((p) => Math.log(0.25) + p.x);
    halves.push({
      training_half: trainingHalf,
      test_half: testHalf,
      n_train: fit.n,
      n_test: test.length,
      fitted_a: fit.a,
      fitted_b: fit.b,
      median_abs_log_error: median(ys.map((y, i) => Math.abs(y - fitted[i]))),
      r2: rSquared(ys, fitted),
      baseline_median_abs_log_error: median(ys.map((y, i) => Math.abs(y - flat[i]))),
      baseline_r2: rSquared(ys, flat),
    });
    actual.push(...ys);
    predictions.push(...fitted);
    baseline.push(...flat);
  }
  return {
    halves,
    combined_median_abs_log_error: median(actual.map((y, i) => Math.abs(y - predictions[i]))),
    combined_r2: rSquared(actual, predictions),
    baseline_median_abs_log_error: median(actual.map((y, i) => Math.abs(y - baseline[i]))),
    baseline_r2: rSquared(actual, baseline),
    n_traded: points.length,
  };
}

export function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  const snap = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(listed) || !Number.isFinite(snap)) return null;
  return Math.max(0, Math.floor((snap - listed) / 86_400_000));
}

function ageBucketIndex(age: number | null): number {
  if (age === null) return 5;
  if (age <= 180) return 0;
  if (age <= 365) return 1;
  if (age <= 730) return 2;
  if (age <= 1095) return 3;
  return 4;
}

function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null || p.mcap_usd === undefined;
}

function fitModel(protocols: SnapshotProtocol[], asOf: string): ModelParams {
  const points: Observation[] = protocols
    .filter((p) =>
      Number.isFinite(p.tvl_usd) && p.tvl_usd > 0 &&
      p.mcap_usd !== null && p.mcap_usd !== undefined &&
      Number.isFinite(p.mcap_usd) && p.mcap_usd > 0)
    .map((p) => ({ protocol: p, x: Math.log(p.tvl_usd), y: Math.log(p.mcap_usd as number) }));
  const fit = fitOLS(points);
  const model = emptyModel();
  model.fitted_a = fit.a;
  model.fitted_b = fit.b;
  model.n = fit.n;
  model.r2 = fit.r2;
  const residuals = new Map<string, number[]>();
  points.forEach((p) => {
    const category = p.protocol.category || 'Other';
    const group = residuals.get(category) || [];
    group.push(p.y - (fit.a + fit.b * p.x));
    residuals.set(category, group);
  });
  const categories = Array.from(new Set(protocols.map((p) => p.category || 'Other'))).sort();
  categories.forEach((category) => {
    const group = residuals.get(category) || [];
    const adjustment = group.length < 3 ? 0 :
      Math.max(-0.7, Math.min(0.7, median(group) * group.length / (group.length + 5)));
    model.category_multipliers[category] = Math.exp(adjustment);
  });
  model.age_buckets = [
    '0–180 days', '181–365 days', '366–730 days',
    '731–1095 days', '1096+ days', 'unknown',
  ].map((label) => ({ label, traded: 0, pre_token: 0, launch_odds: 0.5 }));
  protocols.forEach((p) => {
    const bucket = model.age_buckets[ageBucketIndex(ageInDays(p.listed_at, asOf))];
    if (isPreToken(p)) bucket.pre_token++;
    else bucket.traded++;
  });
  model.age_buckets.forEach((bucket) => {
    bucket.launch_odds = Math.max(0.02, Math.min(0.95,
      (bucket.traded + 5) / (bucket.traded + bucket.pre_token + 10)));
  });
  model.validation = validate(points);
  return model;
}

// Legacy helpers remain available for existing imports, but are not v2 inputs.
export function clampGrowth(change7d: number | null): number {
  const change = Number.isFinite(change7d) ? change7d as number : 0;
  return Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, change));
}
export function growthMultiplier(change7d: number | null): number {
  return 1 + clampGrowth(change7d) / 100 * MODEL.growth_weight;
}
export function maturityMultiplier(ageDays: number | null): number {
  const age = ageDays === null || ageDays === undefined ? MODEL.unknown_age_days : ageDays;
  return MODEL.maturity_floor +
    Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days * MODEL.maturity_range;
}

function rowInputs(p: SnapshotProtocol, asOf: string, model: ModelParams) {
  if (!model.n) throw new Error('Fit the snapshot with buildBoard before scoring.');
  if (!Number.isFinite(p.tvl_usd) || p.tvl_usd <= 0) {
    throw new Error(`Cannot score nonpositive or invalid TVL: ${p.slug}`);
  }
  const categoryMultiplier = model.category_multipliers[p.category || 'Other'] ?? 1;
  const odds = model.age_buckets[ageBucketIndex(ageInDays(p.listed_at, asOf))].launch_odds;
  const value = Math.round(
    Math.exp(model.fitted_a + model.fitted_b * Math.log(p.tvl_usd)) * categoryMultiplier * odds,
  );
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Implied value is outside the supported dollar range: ${p.slug}`);
  }
  return { categoryMultiplier, odds, value };
}

export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelParams = MODEL,
): number {
  return rowInputs(p, asOf, model).value;
}

export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 10_000;
  if (tvlUsd >= 100_000_000) return 1_000;
  return 100;
}

export function holdDaysFor(ageDays: number | null): number {
  if (ageDays === null || ageDays === undefined) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

export function primaryChain(p: SnapshotProtocol): string {
  return p.chains && p.chains.length ? p.chains[0] : 'its main chain';
}

export function actionText(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category || '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `If supported, supply $${capital} of a suitable asset to ${name} on ${chain}.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `If supported, provide $${capital} of liquidity to a suitable ${name} pool on ${chain}.`;
  }
  if (c.includes('bridge')) {
    return `If supported, bridge $${capital} through ${name} to a supported destination and test its app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `If supported, stake $${capital} of an eligible asset through ${name} and retain the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `If supported and appropriate, deposit $${capital} as margin on ${name}; assess liquidation risk first.`;
  }
  if (c.includes('prediction')) {
    return `If eligible, consider a small ${name} market position within a $${capital} budget; losses are possible.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `If supported, deposit $${capital} into a suitable ${name} vault on ${chain}.`;
  }
  if (c.includes('stable')) {
    return `If supported, mint or deposit $${capital} of an eligible stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Check eligibility before considering $${capital} of ${name}'s asset on ${chain}.`;
  }
  if (c.includes('insurance')) {
    return `Review ${name}'s cover on ${chain}; any premium is an additional expense outside the deposit scenario.`;
  }
  return `Check ${name}'s supported actions on ${chain} before considering a $${capital} deposit.`;
}

function formatStep(text: string, cost: string, time: string): string {
  let step = `${text} Cost: ${cost}. Time: ${time}.`;
  if (step.length > 600) step = `${step.slice(0, 597)}...`;
  if (step.length < 20) step += ' Record and review the position.';
  return step;
}

function farmEstimate(p: SnapshotProtocol, asOf: string, value: number, model: ModelParams) {
  const assumptions = model.farm_assumptions;
  const chain = (p.chains?.[0] || '').toLowerCase();
  const family = !chain ? 'unknown' :
    chain === 'ethereum' ? 'ethereum' :
    chain === 'bitcoin' ? 'bitcoin' : 'other';
  const gasPerTransaction = assumptions.gas_usd_per_transaction[family];
  const hold = holdDaysFor(ageInDays(p.listed_at, asOf));
  const transactions = Math.min(assumptions.transaction_max,
    Math.max(assumptions.transaction_min, Math.ceil(hold / 7)));
  const capital = capitalFor(p.tvl_usd);
  const gas = transactions * gasPerTransaction;
  const opportunity = capital * assumptions.annual_capital_cost * hold / 365;
  const hours = (assumptions.setup_minutes + assumptions.review_minutes +
    transactions * assumptions.minutes_per_transaction) / 60;
  const cost = Math.round((gas + opportunity + hours * assumptions.time_cost_usd_per_hour) * 100) / 100;
  const share = value > 0 ? cost / value : null;
  const rewardScenario = value * assumptions.illustrative_airdrop_share;
  const netPerHour = (rewardScenario - gas - opportunity) / hours - assumptions.time_cost_usd_per_hour;
  return { capital, hold, transactions, gasPerTransaction, gas, opportunity, hours, cost, share, netPerHour };
}

export function farmSteps(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelParams = MODEL,
  value: number = impliedValue(p, asOf, model),
): string[] {
  const e = farmEstimate(p, asOf, value, model);
  const a = model.farm_assumptions;
  const breakEven = e.share === null ? 'undefined at zero implied value' :
    `${(e.share * 100).toPrecision(4)}% of implied value`;
  return [
    formatStep(
      'Verify the official app, supported assets, eligibility and withdrawal rules. Use a separate wallet and keep its seed offline.',
      'planning only; estimates below are assumptions, not measured fees',
      `${a.setup_minutes} minutes`,
    ),
    formatStep(
      actionText(p, e.capital, primaryChain(p)),
      `$${e.capital} deposit tier; recoverable principal assumed, but capital can be lost`,
      'included in the transaction budget',
    ),
    formatStep(
      `Budget ${e.transactions} total transactions including entry and exit; perform only supported actions. No activity is known to qualify for rewards.`,
      `assumed $${e.gasPerTransaction}/transaction, $${e.gas} total gas; excludes trading fees, losses and premiums`,
      `${a.minutes_per_transaction} minutes per transaction`,
    ),
    formatStep(
      `Illustrative holding period: ${e.hold} days. Monitor exposure and withdrawal access; this period does not establish eligibility.`,
      `assumed ${(a.annual_capital_cost * 100).toFixed(0)}% annual capital cost: $${e.opportunity.toFixed(2)}`,
      `${e.hold} calendar days; passive holding is not work time`,
    ),
    formatStep(
      'Log transactions and review official rewards information before withdrawing. Decline unsupported actions and stop if costs exceed your budget.',
      'review and logging included in the time budget',
      `${a.review_minutes} minutes; total active time ${e.hours.toFixed(2)} hours`,
    ),
    formatStep(
      `Estimated verdict: break-even share ${breakEven}; total economic cost $${e.cost.toFixed(2)}. ` +
      `At a hypothetical ${(a.illustrative_airdrop_share * 100).toFixed(2)}% share, net/hour is $${e.netPerHour.toFixed(2)} ` +
      `after $${a.time_cost_usd_per_hour}/hour time cost. ` +
      'Share × implied value is an illustrative odds-weighted reward proxy, not a promised allocation. ' +
      'Losses and extra fees raise break-even; no farming recommendation follows.',
      'assumptions, not measured fees',
      `${e.hours.toFixed(2)} active hours`,
    ),
  ];
}

export function scoreRow(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelParams = MODEL,
): BoardRow {
  const inputs = rowInputs(p, asOf, model);
  const estimate = farmEstimate(p, asOf, inputs.value, model);
  return {
    slug: p.slug,
    name: p.name,
    category: p.category || 'Other',
    chains: [...(p.chains || [])],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd ?? null,
    listed_at: p.listed_at,
    age_days: ageInDays(p.listed_at, asOf),
    rank: 0,
    implied_value_usd: inputs.value,
    growth_multiplier: 1,
    maturity_multiplier: 1,
    fitted_a: model.fitted_a,
    fitted_b: model.fitted_b,
    category_multiplier: inputs.categoryMultiplier,
    launch_odds: inputs.odds,
    expected_value_usd: inputs.value,
    farm_cost_usd: estimate.cost,
    breakeven_share: estimate.share,
    farm_steps: farmSteps(p, asOf, model, inputs.value),
  };
}

/**
 * Membership is the complete 40-slug watchlist plus the 160 largest pre-token
 * protocols below the floor. Fitted expected value determines final ranking.
 */
export function buildBoard(
  protocols: SnapshotProtocol[],
  watchlist: string[],
  asOf: string,
  floorUsd: number,
): BoardResult {
  if (!Number.isFinite(floorUsd) || floorUsd <= 0 ||
      !Number.isFinite(Date.parse(`${asOf}T00:00:00Z`))) {
    throw new Error('A valid snapshot date and positive TVL floor are required.');
  }
  const ordered = protocols.slice().sort(compareSlug);
  const bySlug = new Map<string, SnapshotProtocol>();
  ordered.forEach((p) => {
    if (bySlug.has(p.slug)) throw new Error(`Duplicate snapshot slug: ${p.slug}`);
    bySlug.set(p.slug, p);
  });
  const watchSet = new Set(watchlist);
  if (watchlist.length !== 40 || watchSet.size !== 40) {
    throw new Error('The board requires exactly 40 distinct watchlist slugs.');
  }
  const watchRows = Array.from(watchSet).sort().map((slug) => {
    const p = bySlug.get(slug);
    if (!p || !isPreToken(p)) {
      throw new Error(`Watchlist protocol is missing or already traded: ${slug}`);
    }
    return p;
  });
  const earlyPool = ordered
    .filter((p) => isPreToken(p) && !watchSet.has(p.slug) &&
      Number.isFinite(p.tvl_usd) && p.tvl_usd > 0 && p.tvl_usd < floorUsd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlug(a, b))
    .slice(0, 160);
  if (earlyPool.length !== 160) {
    throw new Error('The snapshot has fewer than 160 eligible early protocols.');
  }
  const model = fitModel(ordered, asOf);
  const rows = [...watchRows, ...earlyPool]
    .map((p) => scoreRow(p, asOf, model))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || compareSlug(a, b));
  rows.forEach((row, index) => { row.rank = index + 1; });
  const live: LiveRow[] = ordered
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || compareSlug(a, b))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category || 'Other',
      chains: [...(p.chains || [])],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd as number,
      listed_at: p.listed_at,
    }));
  Object.assign(MODEL, model);
  return {
    rows,
    live,
    watchlist_covered: watchRows.length,
    early_size: earlyPool.length,
    model,
    validation: model.validation as Validation,
  };
}
