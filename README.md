# Satoshi Keeper — selective BTC ledger bot

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![live rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mrzaepudin40/satoshi-keeper-btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![live reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mrzaepudin40/satoshi-keeper-btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trading bot for the make.fun
[BTC Ledger bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4):
it starts with 1 BTC of paper money, answers each 15-minute candle line
(ETH, SOL and RAY quoted in BTC) with one hold/buy/sell decision, and is
scored on the BTC it finishes with times one minus its worst drawdown.

The bot sits in BTC until one asset has genuinely risen against BTC since
the window opened, concentrates in that volatility-tilted leader, and rides
it behind a wide trailing stop. See [STRATEGY.md](STRATEGY.md) for the full
decision rules.

Run it with Node 22.18 or later:

```sh
node main.ts < candles.ndjson
```

It reads candle lines on stdin, writes exactly one decision line per
candle on stdout, uses no network and no dependencies, and exits at EOF.
