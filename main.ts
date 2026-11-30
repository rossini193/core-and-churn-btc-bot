// Core-and-Churn: a cbBTC 1-minute bot for the make.fun bars-replay races.
//
// Why it is shaped this way (from grading the kit's own baselines on the dev
// window): every active 1-minute strategy in the kit (EMA cross, ADX momentum,
// RSI/Bollinger) lost money once each fill had paid the 4 bps fee, the 2 bps
// modelled slippage and its own price impact, while simply holding cbBTC kept
// the window's drift. One-minute momentum and mean-reversion signals in this
// pool are smaller than a round trip's cost, so this bot does not scalp a
// signal. It holds a core position for the drift and runs a small, cheap
// churn sleeve early in the window so the entry trades often (the race ranks
// only entries with at least 20 filled orders) at a bounded friction cost.
//
//   - Core: on the first tradable batch, buy CORE_BPS of the starting capital
//     in one order and hold it to the end of the window. If the order is
//     rejected (a gap past the slippage cap), it is sent again on the next
//     batch until it fills.
//   - Churn: while fewer than CHURN_END tradable bars have passed, buy one
//     small slice (just over the minimum buy) every CYCLE bars, and sell that
//     slice on a small take-profit, on a stop, or after MAX_HOLD bars. A
//     15-bar momentum guard skips a churn buy into a sharp drop. The slice is
//     tracked from the fills the harness reports, by client id, apart from
//     the core, though the harness holds one position for both.
//   - Determinism: decisions use only the closes of the bars received,
//     integer bar counters and float64 + - * / arithmetic. No clock, no
//     randomness, no network, no files: the same bars give the same orders.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** Share of the starting capital the core buys, in bps of it. */
const CORE_BPS = 8800n;
/** The churn sleeve runs while the tradable bar count is below this. */
const CHURN_END = 250;
/** Bars between one churn buy and the next. */
const CYCLE = 16;
/** Churn slice size: this multiple of the minimum buy, in percent. */
const SLICE_MIN_MULT_PCT = 105n;
/** Sell the slice at this gain over its fill price, in bps. */
const TAKE_PROFIT_BPS = 12;
/** Sell the slice at this loss under its fill price, in bps. */
const STOP_BPS = 30;
/** Sell the slice once it has been held this many bars. */
const MAX_HOLD = 10;
/** Skip a churn buy when the momentum over GUARD_LEN bars is below -GUARD_BPS. */
const GUARD_LEN = 15;
const GUARD_BPS = 35;
/** Every order caps its fill this far past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

const closes: number[] = [];
/** Tradable batches answered so far (warm-up batches do not count). */
let barIndex = -1;
let coreSent = false;
let coreDone = false;
let churnBuySent = false;
let churnSellSent = false;
let lastChurnBuyBar = -CYCLE;
/** The churn slice: its filled quantity, its fill price and its age in bars. */
let sliceQty = 0n;
let sliceEntry = 0;
let sliceBars = 0;
/** What each in-flight order was for, by its client id: a client id may be
 * used only once in a run (a repeat is rejected as a duplicate), so every
 * order takes a fresh id from the SDK and its role is remembered here. */
const roles = new Map<string, 'core' | 'churn-buy' | 'churn-sell'>();

function noteFills(batch: Batch): void {
  for (const f of batch.fills) {
    const role = roles.get(f.client_id);
    if (role === undefined) continue;
    roles.delete(f.client_id);
    if (role === 'core') {
      coreSent = false;
      if (f.status === 'filled') coreDone = true;
    } else if (role === 'churn-buy') {
      churnBuySent = false;
      if (f.status === 'filled') {
        sliceQty = BigInt(f.qty);
        sliceEntry = Number(f.price);
        sliceBars = 0;
      }
    } else {
      churnSellSent = false;
      if (f.status === 'filled') {
        sliceQty = 0n;
        sliceEntry = 0;
        sliceBars = 0;
      }
    }
  }
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    noteFills(batch);
    const symbol = state.hello.symbols[0]!.symbol;
    const bar = batch.bars.find((b) => b.symbol === symbol);
    if (bar !== undefined) closes.push(Number(bar.c));
    if (state.warmingUp || bar === undefined) return [];
    barIndex += 1;
    if (sliceQty > 0n) sliceBars += 1;

    const orders: (BuyInput | SellInput)[] = [];
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    // The core: one large buy on the first tradable batch, retried until filled.
    if (!coreDone) {
      if (!coreSent) {
        const target = (BigInt(state.hello.capital.quote_units) * CORE_BPS) / 10000n;
        const notional = target < state.cash ? target : state.cash;
        if (notional >= minNotional) {
          const id = state.clientId();
          roles.set(id, 'core');
          orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
          coreSent = true;
        }
      }
      return orders;
    }

    // The churn slice's exit comes before any new entry.
    if (sliceQty > 0n) {
      if (!churnSellSent && closes.length > 0 && sliceEntry > 0) {
        const gainBps = ((closes[closes.length - 1]! / sliceEntry) - 1) * 10000;
        if (gainBps >= TAKE_PROFIT_BPS || gainBps <= -STOP_BPS || sliceBars >= MAX_HOLD) {
          const id = state.clientId();
          roles.set(id, 'churn-sell');
          orders.push({ side: 'sell', symbol, qty: sliceQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
          churnSellSent = true;
        }
      }
      return orders;
    }

    // A new churn slice, on its cycle, inside the churn phase, cash permitting,
    // and not into a sharp drop.
    if (
      !churnBuySent &&
      barIndex < CHURN_END &&
      barIndex - lastChurnBuyBar >= CYCLE &&
      closes.length > GUARD_LEN
    ) {
      const momentumBps = ((closes[closes.length - 1]! / closes[closes.length - 1 - GUARD_LEN]!) - 1) * 10000;
      const slice = (minNotional * SLICE_MIN_MULT_PCT) / 100n;
      if (momentumBps > -GUARD_BPS && state.cash >= slice) {
        const id = state.clientId();
        roles.set(id, 'churn-buy');
        orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
        churnBuySent = true;
        lastChurnBuyBar = barIndex;
      }
    }
    return orders;
  },
});
