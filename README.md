# Token Radar — pre-token protocols ranked by implied value

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/n1uz1/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/n1uz1/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for [Build the best token launch radar](https://make.fun/bounty/token-radar-01) (`token-radar-01`).

## What the radar does

Token Radar answers one question: **which pre-token protocol is worth farming next, and what do I do about it?**

It reads a sealed snapshot of the protocol universe, finds the protocols that
record no token, ranks them by an **implied value** — what a launch would be
worth if the protocol's record stayed as it is — and gives every ranked
protocol a concrete farm plan with costs and times.

- **The board**: 200 pre-token protocols ranked by implied value. The 40
  protocols on the snapshot's watchlist are all covered (the floor, never the
  ceiling), plus 160 early pre-token protocols below the $50M floor, found by
  TVL alone — so the radar finds future launches early, not just the biggest
  names.
- **Detail view for every protocol**: click any row (or a "fastest growing"
  card) to open its model breakdown line by line — base, growth multiplier,
  maturity multiplier, implied value — and its six-step farm plan. The page
  recomputes the row from the snapshot figures and checks it against the
  number `board.json` carries, so screenshot and code agree.
- **Filters and sorting**: search by name, category or chain; filter by
  category and by chain; sort by implied value, TVL, 7d change, age or name;
  a watchlist-only toggle; and a separate Live token tab for the protocols
  whose token already trades (shown with their market cap, set aside from
  the pre-token ranking — never mixed into it).
- **Fastest growers**: the four fastest-growing board protocols this week,
  as a second lens on the same rows.

## The value model (v2 — fitted, held-out tested)

One function scores every row from the snapshot's own figures
(`lib/model.ts`; the page's `impliedOf` is the same formula).
No protocol name is ever special-cased, and no row is hand-picked.

The size curve is **fitted, not assumed**: OLS of log(market cap) on
log(TVL) over the 128 traded protocols in the sealed snapshot with a
positive market cap (slope 0.5223, intercept 6.9646, in-snapshot log
R² 0.1939). Of the 758 protocols, 144 record a token at all and 614
record none; the 16 recorded market caps of $0 or less are placeholders,
so they are left out of the fit and of the "traded" counts below. Each
row's value is then:

```
implied = round( exp(fitted_a + fitted_b * ln(tvl_usd))
  x category_multiplier x launch_odds )
```

- **Category multiplier**: each category's median residual (log mcap minus
  fitted) over its traded protocols, shrunk toward 0 by n/(n+5) and clamped
  to [−0.7, +0.7] in log space; categories with fewer than 3 traded
  protocols get multiplier 1.
- **Launch odds**: the traded fraction in the protocol's age bucket
  (0–180d, 181–365d, 366–730d, 731–1095d, 1096+d, unknown), where
  "traded" means a positive recorded market cap, smoothed with 5 traded
  + 5 pre-token pseudo-counts per bucket and clamped to [0.02, 0.95].
  Older buckets launch more often in this snapshot, so they score
  higher odds. Protocols with no listing date sit in the "unknown"
  bucket (odds 0.3220).
- **Held-out validation** (computed at runtime from the snapshot, shown on
  the dashboard's "Model check" strip): traded protocols are split into
  two halves by a deterministic hash of slug; the OLS is fitted on each
  half and tested on the other. Combined held-out median absolute log
  error 1.2570 vs 1.5914 for the old flat TVL × 0.25 baseline, held-out
  log R² 0.1726 vs 0.0294 — the fitted model beats the baseline on both
  halves. All 200 rows recompute exactly from the serialized model.

"Records no token" means DefiLlama records no token for the protocol — it is
not proof that none exists. Implied value is this entry's own estimate, never
a price, and nothing here predicts whether or when a token is issued.

## Farm plans

Each protocol's plan is derived from its own record — category, chains, TVL
and age — never from a hand-written list of names (`lib/model.ts`
`farmPlan`). Every plan has six steps, each with a cost and a time: a fresh
wallet, the category's own action (supply, provide liquidity, bridge, stake,
deposit margin, mint, …) with the deposit the protocol's size calls for
($100 under $100M TVL, $1,000 under $1B, $10,000 above), one qualifying
action a week, a hold of 30–60 days, claiming only from a link the protocol
itself publishes, and a farm log. Gas is $20 per transaction on Ethereum,
$10 on Bitcoin, $2 elsewhere; the break-even share in the last step is the
plan's total cost divided by the row's implied value.

## Data source

Sealed snapshot, DefiLlama protocol index, fetched once by the house:

- `as_of`: **2026-11-14**
- `source`: `DefiLlama https://api.llama.fi/protocols, fetched 2026-11-14T01:18:33.201Z`
- 758 protocols at or above $5,000,000 TVL; 40 on the watchlist (floor $50,000,000)

No live data is fetched — the sealed snapshot is the only data source.

## How to run

Node.js 22.18 or later, standard library only, no install step:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

That writes `out/board.json` (200 rows), `out/data.js`, `out/dashboard/`,
`out/screenshots/` and `out/dossier.json` (built with the vendored
`vendor/makefun-board.ts`, copied unchanged from the kit).

To view the dashboard, serve `out/` and open `dashboard/index.html`
(it reads `data.js` beside it and renders with no network):

```sh
python3 -m http.server --directory out 8000
```

## Layout

- `main.ts` — entrypoint: reads the snapshot, writes the board, data, dashboard, screenshots and dossier
- `lib/model.ts` — the model, the board builder and the farm-plan derivation
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js` (no network)
- `screenshots/` — the board, a protocol detail view, and a filtered view (1440×900)
- `vendor/makefun-board.ts` — make.fun's dossier library, unchanged from the kit

## License

MIT — see `LICENSE`.
