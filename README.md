# Sounding · Launch radar

[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Live rank](https://make.fun/badge/token-radar-01/n1uz1/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Live reward](https://make.fun/badge/token-radar-01/n1uz1/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Sounding ranks 200 protocol records by estimated launch value using the sealed November 14, 2026 snapshot. It includes the entire 40-protocol watchlist and 160 additional discovery records. The traded view lists the 128 protocols with a positive reported market cap. The only data input is the kit’s snapshot.

## Open the board

Use Node 22.18 or later. The grader sets both environment variables and runs the entrypoint without arguments.

```sh
MAKEFUN_INPUT_DIR=../kit-download/token-radar-01-kit/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Open `out/dashboard/index.html` directly in a browser. The page reads its local sibling data script at `../data.js`. Search by name or slug, sort column headers, filter by chain or category, and select a protocol for its valuation and six-step plan. The Market charts and four headline figures describe the complete snapshot board while filters apply to the table.

An explicit `--input path/to/snapshot.json` takes precedence. With no flag the program checks `MAKEFUN_INPUT_DIR`, `/input`, then `./input`. Output defaults to `/output`. The program copies the dashboard and its three saved browser captures and uses the kit's unchanged dossier builder.

## Reading a valuation

1. Estimate natural-log market cap from log(TVL / $100M), log chain count and four category-family indicators. Pooling categories lets small groups share an estimate. The families cover lending and managed capital, staking, collateral-backed assets, and trading venues. Other categories receive the reference multiplier.
2. Group all snapshot protocols by age since listing (under one year, one to three years, three years or longer, or missing) and seven-day TVL direction (falling, flat or rising, or missing). Estimate token prevalence in each group with ten pseudo-observations at the snapshot-wide prevalence. A recorded symbol, Gecko ID or positive cap counts as token evidence. The cross-sectional share supplies a launch-odds scenario weight. Future issuance, timing and eligibility remain unknown.
3. Multiply the fitted market cap by that weight and round to whole dollars. The board includes every watchlist member, then fills its remaining places by implied value among other records with no token evidence. It screens out named exchange products, wrapped and staked products, and bridge, liquid staking and CEX categories. Discovery can include protocol versions and related products. Parent relationships are unavailable outside the kit's curated watchlist. Break ties by slug.
4. Compare the plan's assumed $4 total transaction budget with the implied network value. The break-even percentage is 100 × $4 / implied value. Principal, active minutes and gas ceilings are planning assumptions. A user's possible payout also depends on distribution size, individual allocation and actual costs.

## Offline fit and model check

The cap regression uses natural logs, Huber loss with threshold 2 and a unit ridge penalty on every coefficient except the intercept. Starting from equal weights, each of 30 offline iterations solves weighted ridge least squares and updates weights to min(1, 2 / absolute residual). The model file stores three coefficient vectors. The production vector uses all 128 positive caps. Each validation vector excludes one FNV-1a slug-hash parity. The run scores each protocol with its excluded-fold vector and pools predictions across folds (59 and 69 observations). The snapshot includes one negative cap and fifteen zero caps, all excluded from the log target.

| Pooled holdout score | Log R² | Median absolute log error |
| --- | ---: | ---: |
| TVL × 0.25 | 0.0294 | 1.5914 |
| Previous entry (brief) | 0.1726 | 1.2570 |
| Sounding | 0.2617 | 1.1887 |

The same folds informed feature selection. These scores describe that comparison and have no independent final-test interpretation. Continuous age, seven-day growth, category-by-TVL slopes and quadratic TVL did not consistently improve the joint cap metrics. Age and growth direction enter the separate prevalence calculation. The cap validation evaluates traded valuations only. It cannot validate future launch odds or returns.

## Reproduce the output check

```sh
export MAKEFUN_INPUT_DIR=../kit-download/token-radar-01-kit/input
MAKEFUN_OUTPUT_DIR=out-a node main.ts && MAKEFUN_OUTPUT_DIR=out-b node main.ts &&
  cmp out-a/board.json out-b/board.json && cmp out-a/dossier.json out-b/dossier.json
```
