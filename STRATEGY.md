# Strategy — Satoshi Keeper

## The problem

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles for 288 steps (72 hours). Each candle line
must be answered with one decision: hold, or buy/sell a whole percent
(20–100) of total holdings. Orders fill at the asset's next candle open and
pay a 0.3% fee. The score is the final BTC multiplied by one minus the
worst drawdown of the equity curve, and an entry with no filled trade takes
no prize.

Two facts shape everything:

1. **Fees and the drawdown multiplier punish churn.** A round trip costs
   0.6% before any price move, and every interim dip from an equity peak is
   charged again in the multiplier. In backtests, an eager momentum bot
   that trades hundreds of times keeps only about 0.62 of its BTC.
2. **Only the top places pay.** Pure capital preservation (one tiny trade,
   score ≈ 0.998) almost never places. The bot must accept concentrated
   risk when — and only when — an asset is demonstrably beating BTC.

## Decision rules

The bot tracks each asset's closes and its own orders (a buy or sell
decided on one step is assumed to fill at that asset's next candle open;
if the asset skips a step, the order is treated as rejected).

- **Wait.** No entry during the first 24 steps (6 hours). The bot starts
  cold, with no history before the window, so early candles are for
  measuring, not trading.
- **Enter the leader.** From step 24 to step 260, if no position is held
  and the cooldown has passed, score each asset by its return since the
  window opened plus half its realized volatility scaled to a day
  (`ret + 0.5 * sigma * sqrt(96)`, sigma from the last 48 log returns).
  The volatility bonus tilts selection toward SOL and RAY, where the
  upside tail lives, at equal return. Buy only the leading asset, and
  only once it is up more than 1% against BTC since the open — proof of
  relative strength, not a forecast. Size by asset: ETH 80%, SOL 95%,
  RAY 100% of total holdings.
- **Ride with a wide stop.** Sell 100% when the close falls 5% below the
  peak close since entry, or 6.5% below the entry fill price. Wide stops
  avoid being shaken out of the one trend that matters; the drawdown
  charge for a 5% give-back is the price of staying in a possible
  double-digit move.
- **Re-enter sparingly.** At most two entries per window, with a 16-step
  (4-hour) cooldown after an exit. A second entry must again be the
  leader and again be up more than 1% since the open.
- **Guarantee eligibility.** If nothing ever qualified, buy 20% of ETH at
  step 252 (or of whatever asset is trading from step 268) and sell it on
  the next step, retrying if the buy does not fill. That is one filled
  trade at minimal risk.

Malformed lines are answered with hold, so the bot stays in lockstep
whatever arrives. There is no randomness and no network access: the same
candles always produce the same decisions.

## Why these parameters

Parameters were chosen on rolling 72-hour windows of public 15-minute
history (ETH/BTC, SOL/BTC, and RAY/BTC derived from USDT pairs; 949
overlapping windows over about 240 days, each window starting cold like
the final), not on the practice window. Honest summary of that evidence:

- Median score ≈ 0.970, mean ≈ 0.964; about 14% of windows score above 1,
  about 6% above 1.03 and about 4% above 1.05. Typical worst drawdown is
  about 3.7%, and the bot trades about twice per window.
- That median is below the ≈ 0.998 of doing almost nothing. This is a
  tournament entry, not a savings account: it trades a small typical loss
  for a real chance at the scores that place.
- Eager variants (lower entry bar, tighter stops, more entries) all
  scored worse in the median and no better in the tail; wider stops and
  fewer entries were consistently better. The chosen values sit in a flat
  region of the parameter space rather than on a spike, and behaved
  similarly in both halves of the history.
- On the practice window the bot scores about 1.03. That number is
  provisional and proves little: the practice window is known in advance
  and the final window is not.
