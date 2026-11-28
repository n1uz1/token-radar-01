// Token Radar — the value model, the board builder and the farm plans.
//
// One function scores every protocol from the sealed snapshot's own figures.
// No protocol name is ever special-cased and no row is hand-picked: the
// inputs are TVL, the 7-day change, the listing date, the category and the
// chains, and nothing else.
//
//   implied = round( tvl_usd x 0.25
//     x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
//     x (0.6 + min(age_days, 1095) / 1095 x 0.4) )
//
// The dashboard page carries the same formula (its impliedOf), so a row the
// page recomputes from the snapshot figures always matches the number the
// board file carries.

export const MODEL_VERSION = 'v1';

/** The model's constants, kept in one place so the page can print them. */
export interface ModelParams {
  /** A launch is worth a quarter of the value already locked. */
  base_multiple: number;
  /** The 7-day change is clamped to this floor, in per cent. */
  growth_floor: number;
  /** The 7-day change is clamped to this cap, in per cent. */
  growth_cap: number;
  /** Half of the (clamped) growth moves the value. */
  growth_weight: number;
  /** The maturity multiplier starts here for a brand-new protocol. */
  maturity_floor: number;
  /** Maturity rises to 1.0 over this many days (three years). */
  maturity_days: number;
  /** The maturity multiplier's range above its floor. */
  maturity_range: number;
  /** Days of age assumed when no listing date is recorded. */
  unknown_age_days: number;
}

export const MODEL: ModelParams = {
  base_multiple: 0.25,
  growth_floor: -60,
  growth_cap: 120,
  growth_weight: 0.5,
  maturity_floor: 0.6,
  maturity_days: 1095,
  maturity_range: 0.4,
  unknown_age_days: 365,
};

/** One protocol as the sealed snapshot records it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  /** TVL change over 7 days, in per cent (12.5 is +12.5%), or null. */
  change_7d: number | null;
  /** Market cap in USD, or null when DefiLlama records no token. */
  mcap_usd: number | null;
  /** First listing date, "YYYY-MM-DD", or null when not reported. */
  listed_at: string | null;
}

/** One ranked row of the board, with the model's own working shown. */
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
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** A protocol whose token already trades, set aside from the ranking. */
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
}

/** Whole days between a listing date and the snapshot date, or null. */
export function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  const snap = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(listed) || Number.isNaN(snap)) return null;
  const days = Math.floor((snap - listed) / 86_400_000);
  return days < 0 ? 0 : days;
}

/** The 7-day change, clamped to the model's window, in per cent. */
export function clampGrowth(change7d: number | null): number {
  const change = change7d === null || change7d === undefined ? 0 : change7d;
  return Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, change));
}

/** How much the (clamped) 7-day change moves the value: 1 plus half of it. */
export function growthMultiplier(change7d: number | null): number {
  return 1 + (clampGrowth(change7d) / 100) * MODEL.growth_weight;
}

/** How much age with no token moves the value: 0.6 rising to 1.0 over 3 years. */
export function maturityMultiplier(ageDays: number | null): number {
  const age = ageDays === null || ageDays === undefined ? MODEL.unknown_age_days : ageDays;
  const capped = Math.min(Math.max(age, 0), MODEL.maturity_days);
  return MODEL.maturity_floor + (capped / MODEL.maturity_days) * MODEL.maturity_range;
}

/** The implied value of one protocol, in whole dollars, at least $1. */
export function impliedValue(p: SnapshotProtocol, asOf: string): number {
  const age = ageInDays(p.listed_at, asOf);
  const value =
    p.tvl_usd * MODEL.base_multiple * growthMultiplier(p.change_7d) * maturityMultiplier(age);
  return Math.max(1, Math.round(value));
}

/** The capital a farm plan asks for, from the protocol's size alone. */
export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** How long a position must be held, from the protocol's age alone. */
export function holdDaysFor(ageDays: number | null): number {
  if (ageDays === null || ageDays === undefined) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

/** The protocol's main chain, or a neutral phrase when none is listed. */
export function primaryChain(p: SnapshotProtocol): string {
  return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain';
}

/**
 * The category's own action for the farm plan. The category decides the
 * action; the name is only ever printed inside it, never matched on.
 */
export function actionText(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category || '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} and place one market position on ${name}.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** One farm step as a single string: the action, its cost and its time. */
function formatStep(text: string, cost: string, time: string): string {
  let step = `${text} Cost: ${cost}. Time: ${time}.`;
  if (step.length > 600) step = `${step.slice(0, 596)}...`;
  if (step.length < 20) step += " Hold the position and check the protocol's own page.";
  return step;
}

/**
 * The six-step farm plan for one protocol, derived from its own record —
 * category, chains, TVL and age — never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, asOf: string): string[] {
  const chain = primaryChain(p);
  const capital = capitalFor(p.tvl_usd);
  const age = ageInDays(p.listed_at, asOf);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  return [
    formatStep(
      'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      'under $3 of gas for the first transaction',
      '5 minutes',
    ),
    formatStep(
      actionText(p, capital, chain),
      `$${capital} of capital and about $${gas} of gas`,
      '15 minutes to set up',
    ),
    formatStep(
      'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      'about $2 of gas a week',
      '10 minutes a week',
    ),
    formatStep(
      `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      `the $${capital} stays in the position`,
      `${hold} days`,
    ),
    formatStep(
      "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      'no fee to check, and never pay to claim',
      '10 minutes',
    ),
    formatStep(
      'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      'nothing but the log',
      '5 minutes',
    ),
  ];
}

/** Score one protocol into a board row, rank assigned later by the board. */
export function scoreRow(p: SnapshotProtocol, asOf: string): BoardRow {
  const age = ageInDays(p.listed_at, asOf);
  const growth = growthMultiplier(p.change_7d);
  const maturity = maturityMultiplier(age);
  return {
    slug: p.slug,
    name: p.name,
    category: p.category || 'Other',
    chains: [...p.chains],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    age_days: age,
    rank: 0,
    implied_value_usd: Math.max(
      1,
      Math.round(p.tvl_usd * MODEL.base_multiple * growth * maturity),
    ),
    growth_multiplier: Number(growth.toFixed(4)),
    maturity_multiplier: Number(maturity.toFixed(4)),
    farm_steps: farmSteps(p, asOf),
  };
}

/**
 * Build the board from the snapshot.
 *
 * A protocol is pre-token when DefiLlama records no token for it (mcap_usd
 * is null) — that is not proof that none exists. The board is the whole
 * watchlist (the floor, never the ceiling) plus the 160 pre-token protocols
 * below the floor with the most TVL, ranked by implied value. Protocols
 * whose token already trades are set aside as the live list, never mixed
 * into the ranking.
 */
export function buildBoard(
  protocols: SnapshotProtocol[],
  watchlist: string[],
  asOf: string,
  floorUsd: number,
): BoardResult {
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const preToken = protocols.filter((p) => p.mcap_usd === null || p.mcap_usd === undefined);
  const watchSet = new Set(watchlist);
  const watchRows = watchlist
    .map((slug) => bySlug.get(slug))
    .filter((p): p is SnapshotProtocol => p !== undefined && p.mcap_usd === null);
  const earlyPool = preToken
    .filter((p) => !watchSet.has(p.slug) && p.tvl_usd < floorUsd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 160);
  const chosen = [...watchRows, ...earlyPool];
  const rows = chosen
    .map((p) => scoreRow(p, asOf))
    .sort(
      (a, b) =>
        b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1),
    );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  const live: LiveRow[] = protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd !== undefined)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category || 'Other',
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd as number,
      listed_at: p.listed_at,
    }));
  return { rows, live, watchlist_covered: watchRows.length, early_size: earlyPool.length };
}
