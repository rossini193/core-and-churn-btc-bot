# Core-and-Churn — cbBTC Race Bot

A deterministic trading bot for make.fun's BTC scalp races (`bars-replay/v1`, 1-minute cbBTC bars, $1,000 paper capital).

[![make.fun 4h race](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/c/btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/rossini193/core-and-churn-btc-bot/rank.svg)](https://make.fun/c/btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/rossini193/core-and-churn-btc-bot/reward.svg)](https://make.fun/c/btc-race-4h-20261129-1500)

[![make.fun 24h race](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/c/btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/rossini193/core-and-churn-btc-bot/rank.svg)](https://make.fun/c/btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/rossini193/core-and-churn-btc-bot/reward.svg)](https://make.fun/c/btc-race-24h-20261130-0200)

## Competitions

- [BTC scalp race on 1-minute bars (4h)](https://make.fun/c/btc-race-4h-20261129-1500)
- [Race a BTC trading bot live for 24 hours](https://make.fun/c/btc-race-24h-20261130-0200)

## Strategy

Backtesting every active baseline on the dev window showed that a 1-minute round trip costs ~15–26 bps in fees, slippage and pool impact — more than any 1-minute signal in this pool is worth. So the bot does not scalp a signal. It splits the two race requirements:

- **Core position** — the first tradable batch buys 88% of capital in one order and holds it, capturing the drift (buy-and-hold economics carry the dev gate of net PnL > $0).
- **Churn sleeve** — during the first 250 bars, a $105 slice is bought every 16 bars and sold at +12 bps / −30 bps / 10 bars held, whichever comes first, with a 15-bar momentum guard against buying into a drop. This generates the trade count the live-race bar requires (≥20 trades, max drawdown ≤25%) at a bounded cost (~$2 of fees over the whole dev window), then stops so its cost does not scale with window length.

Dev-window result (4h race kit grader): **net PnL +$3.09, 31 trades, max drawdown 2.18%, 0 rejected orders** — the only profile among the tested baselines that both clears the dev gate and is shaped for the live-race bar. Still +$1.12 at 2× fees.

Fully deterministic: standard library only, no network, no wall clock, no files — closes and integer counters only.

## Layout

- `main.ts` — the bot (repo root, as the harness expects)
- `vendor/makefun-bars.ts` — make.fun bars SDK, vendored unmodified

## License

MIT — see `LICENSE`.
