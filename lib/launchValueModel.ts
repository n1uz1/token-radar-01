type Protocol = {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  listed_at: string | null; change_7d: number | null; mcap_usd: number | null;
  gecko_id: string | null; symbol: string | null;
};
type Snapshot = { as_of: string; protocols: Protocol[]; floor_usd: number; watchlist: string[] };

// Huber log-cap regression, delta 2, unit L2 penalty, unpenalized intercept.
// First two vectors exclude the corresponding FNV parity, last uses all positive caps.
const fits = [
  [17.288960549618483,.6398926324898844,-.959357236587789,-1.4410672198245018,-.9151009482148351,.5324492523113562,-.040438524423211025],
  [17.167462598542098,.5205763095160919,-1.2850410514418713,-1.6145533766890463,-.5404288480074034,-.05195875599441024,-.059539851243974144],
  [17.376437288193056,.5930421255798529,-1.2581520001236954,-1.8157292156707603,-.8322710629081989,.06914911677506505,-.08331985371289485]
];
const families = [
  ['Lending','Uncollateralized Lending','Yield','Yield Aggregator','Leveraged Farming','Onchain Capital Allocator','Risk Curators','Liquidity Manager','Vaults','Indexes'],
  ['Liquid Staking','Liquid Restaking','Staking Pool','Restaking','Restaked BTC'],
  ['CDP','Dual-Token Stablecoin','RWA'],
  ['CEX','Dexs','Derivatives','Prediction Market','Options','NFT Marketplace','Launchpad']
];
function fitImpliedValue(p: Protocol, w = fits[2]) {
  const group = families.findIndex(list => list.includes(p.category || ''));
  const category_multiplier = group < 0 ? 1 : Math.exp(w[2 + group]);
  const base = Math.exp(w[0] + w[1]*Math.log(p.tvl_usd/1e8) + w[6]*Math.log(Math.max(1,p.chains.length)));
  return {base_cap_usd: base, category_multiplier, fitted_cap_usd: base*category_multiplier};
}
function fold(slug: string) {
  let hash = 2166136261;
  for (const byte of Buffer.from(slug)) hash = Math.imul(hash ^ byte, 16777619);
  return hash & 1;
}
export function validateHoldout(traded: Protocol[]) {
  const truth = traded.map(p => Math.log(p.mcap_usd!));
  const mean = truth.reduce((a,b) => a+b,0)/truth.length;
  const variance = truth.reduce((s,v) => s+(v-mean)**2,0);
  function score(predictions: number[]) {
    const errors = predictions.map((v,i) => Math.abs(Math.log(v)-truth[i])).sort((a,b) => a-b);
    const mid = Math.floor(errors.length/2);
    return {r2: 1-errors.reduce((s,v) => s+v*v,0)/variance,
      median_abs_log_error: (errors[mid]+errors[Math.floor((errors.length-1)/2)])/2};
  }
  return {sample: traded.length, folds: [0,1].map(n => traded.filter(p => fold(p.slug)===n).length),
    model: score(traded.map(p => fitImpliedValue(p,fits[fold(p.slug)]).fitted_cap_usd)),
    baseline: score(traded.map(p => p.tvl_usd*.25))};
}
function ageOf(p: Protocol, date: string) {
  return p.listed_at ? Math.max(0,(Date.parse(date)-Date.parse(p.listed_at))/86400000) : null;
}
function cohort(p: Protocol,date: string) {
  const age = ageOf(p,date);
  const band = age === null ? 'Undated' : age < 365 ? 'Under 1 year' : age < 1095 ? '1–3 years' : '3+ years';
  const trend = p.change_7d === null ? 'unknown trend' : p.change_7d >= 0 ? 'flat or rising' : 'falling';
  return band+' / '+trend;
}
function recorded(p: Protocol) {return Boolean(p.symbol || p.gecko_id || (p.mcap_usd ?? 0)>0)}
type Cohort = {count:number; tokens:number};
function impliedValueFor(p:Protocol,date:string,peers:Cohort,prior:number) {
  const fit = fitImpliedValue(p);
  const launch_odds = (peers.tokens+10*prior)/(peers.count+10);
  return {...fit, launch_odds, cohort:cohort(p,date), cohort_size:peers.count, cohort_tokens:peers.tokens,
    implied_value_usd: Math.max(1,Math.round(fit.fitted_cap_usd*launch_odds))};
}
function farmPlanFor(p: Protocol, value: number) {
  const chain=p.chains[0] || 'a supported network';
  const category=p.category || '';
  let action='identify the smallest reversible action and preview its exit';
  if (/Lending|CDP/.test(category)) action='preview a supply and full redemption without borrowing';
  else if (/Curator|Allocator|Yield|Index|Vault|Farm|Basis/.test(category)) action='inspect a listed strategy, its deposit asset, redemption queue and exit fees';
  else if (/Dexs|Derivative|Market/.test(category)) action='quote a small spot trade or fully collateralized position and price its reversal';
  else if (/Stak|Restaking/.test(category)) action='check delegation eligibility, unbonding time and minimum redeemable size';
  else if (/RWA|CeDeFi/.test(category)) action='check access restrictions, minimum subscription and redemption windows';
  const share = 100*4/value;
  return {principal_usd:25, fee_budget_usd:4, minutes:37, break_even_pct:share,
    farm_steps:[
      `Verify the official interface for ${p.name} and confirm it supports ${chain}. Check published eligibility before connecting. $0 gas · 5 min.`,
      `On ${chain}, ${action}. Stop if a $25 position cannot be closed within your budget. $0 gas · 8 min.`,
      'Preview entry and exit. Reserve $4 total for gas, fees and slippage. Reject unlimited approvals and skip if either quote exceeds $2. $0 gas · 5 min.',
      'If the checks pass, execute the previewed action once with at most $25 principal. Save the transaction hash and the asset units received. Up to $2 gas and fees · 6 min.',
      'Check the recorded balance against the receipt. When redemption opens, unwind the position and remove any residual allowance within the exit budget. Up to $2 gas and fees · 8 min.',
      `Reconcile the returned principal and fees. At $4 spent, break-even requires ${share.toPrecision(3)}% of implied network value before time or principal losses. $0 gas · 5 min.`
    ]};
}
export function buildBoard(s: Snapshot) {
  const watched = new Set(s.watchlist);
  const traded = s.protocols.filter(p => (p.mcap_usd ?? 0)>0);
  const prior = s.protocols.filter(recorded).length/s.protocols.length;
  const cohorts = new Map<string,Cohort>();
  for (const p of s.protocols) {
    const key = cohort(p,s.as_of);
    const group = cohorts.get(key) || {count:0,tokens:0};
    group.count++; group.tokens+=Number(recorded(p)); cohorts.set(key,group);
  }
  const product = /\b(wrapped|staked|staking)\b|^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i;
  const excluded = ['CEX','Bridge','Canonical Bridge','Cross Chain Bridge','Liquid Staking','Liquid Restaking','Restaked BTC'];
  const candidates=s.protocols.filter(p => !recorded(p) && (watched.has(p.slug) ||
    (!product.test(p.name) && !excluded.includes(p.category || ''))));
  const sorted=candidates.map(p => ({
    ...p,watchlist:watched.has(p.slug),age_days:ageOf(p,s.as_of),chain_count:p.chains.length,
    ...impliedValueFor(p,s.as_of,cohorts.get(cohort(p,s.as_of))!,prior)
  })).sort((a,b) => b.implied_value_usd-a.implied_value_usd || (a.slug<b.slug?-1:1));
  const early = new Set(sorted.filter(p=>!p.watchlist).slice(0,200-watched.size).map(p=>p.slug));
  const rows=sorted.filter(p => p.watchlist || early.has(p.slug)).map((p,i) => ({
    ...p,rank:i+1,...farmPlanFor(p,p.implied_value_usd)
  }));
  if(rows.length!==200 || rows.filter(p=>p.watchlist).length!==watched.size) throw Error('Candidate coverage mismatch');
  return {as_of:s.as_of,floor_usd:s.floor_usd,universe:s.protocols.length,watchlist_total:watched.size,
    recorded_count:s.protocols.filter(recorded).length,validation:validateHoldout(traded),rows,
    traded:traded.slice().sort((a,b)=>b.mcap_usd!-a.mcap_usd!).map(p=>({...p,age_days:ageOf(p,s.as_of),chain_count:p.chains.length}))};
}
