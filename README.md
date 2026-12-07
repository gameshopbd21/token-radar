# Ghost Token Radar — Pricing Launches That Haven't Happened

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gameshopbd21/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gameshopbd21/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

**Ghost Token Radar prices tokens that do not exist:** it values every
protocol with no token on record as if it launched today, then hands you
the farm plan to be positioned if the ghost ever turns real.

An entry for make.fun's **Build the best token launch radar** bounty
(`token-radar-01`). It reads the sealed DefiLlama snapshot, ranks every
eligible protocol that records no token by the market value a launch would
imply on today's record, and gives each one a concrete farm plan.

## The model

```
implied value = TVL × peer multiple × saturation × 7-day growth × maturity × chain breadth
```

- **Peer multiple** — median market-cap/TVL of already-tokenized protocols in
  the same category, log-shrunk toward the global median with weight
  `n/(n+6)` so a category with one loud peer cannot dominate; clamped to
  `[0.02, 2.50]`. Tokenized protocols are never ranked; they only price
  their pre-token peers.
- **Saturation** — `(TVL / $100M)^-0.06`: each extra dollar of TVL is worth
  a little less than the last.
- **Growth** — `exp(0.012 × change_7d)`, clamped to ±30%; a missing
  `change_7d` is neutral, not evidence against the protocol.
- **Maturity** — `0.82 + 0.18 × (1 − exp(−age_years/1.5))` from `listed_at`
  to the snapshot date; years run with no token recorded is a proven record.
- **Breadth** — `1 + 0.03 × log2(chain count)`, capped at 1.12.

Eligibility mirrors the house watchlist rule without its $50M floor: no token
recorded, not a wrapped/staked/bridged product, not a CEX, not a versioned
re-listing, no exchange-name prefix. The whole watchlist is covered, plus
the early protocols below the floor. An implied value is conditional — what
a token would be worth if it launched on today's record — never a prediction
that one will.

Each row also carries an uncertainty band (wider when the peer set is thin or
fields are missing), a 0–100 radar score, signals, watch-outs, and a
five-step farm plan sized to the protocol's TVL tier with costs and cadence.

## Run it

Node 22, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

In the grader it reads `/input/snapshot.json` and writes `/output/`:
`board.json` (the ranked board), `data.js` (the dashboard's data),
`dashboard/` and `screenshots/` (copied from this repo), and `dossier.json`
via `buildDossier` from `vendor/makefun-board.ts`. Open
`out/dashboard/index.html` to open Ghost Token Radar: filter by segment, category,
chain or search, sort six ways, and open any protocol for its valuation
breakdown and farm plan. Views are linkable through the URL hash, e.g.
`#seg=watchlist&cat=Lending`.

## Layout

- `main.ts` — entry program: snapshot in, gate outputs out
- `lib/model.ts` — eligibility, peer multiples, valuation, farm plans
- `dashboard/` — static page (`index.html`, `app.css`, `app.js`), offline
- `screenshots/` — board, protocol detail, filtered view
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged

## License

MIT © 2026 ShohaNur
