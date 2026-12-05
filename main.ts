// Satoshi Keeper — a selective BTC-ledger trading bot.
//
// Protocol (agent-fun/btc-ledger/v1): one candle line in on stdin, exactly
// one decision line out on stdout, in lockstep. A candle line is
//   {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...",
//    "close":"...","volume":"0"}
// with prices as integer strings in pBTC per whole unit. A decision is
//   {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// where pct is a whole percent (20..100) of total holdings. Orders fill at
// the asset's next candle open with a 0.3% fee. The score is the final BTC
// times one minus the worst drawdown, so path matters as much as outcome.
//
// Strategy in one paragraph: sit in BTC until one of ETH/SOL/RAY has
// actually risen at least 1% against BTC since the window opened. Pick the
// leader by return since the open plus a bonus for realized volatility
// (the score's upside tail lives in the volatile assets), concentrate
// 80-100% depending on the asset, and ride it behind a wide 5% trailing
// stop. At most two entries, with a cooldown between them. If nothing ever
// qualifies, a small late buy/sell guarantees the one filled trade the
// rules require. Everything is deterministic: same candles, same answers.

const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof ASSETS)[number];

const ENTRY_STEP = 24; // observe the first 6 hours before entering
const MIN_RET = 0.01; // leader must be up 1% vs BTC since the window opened
const VOL_BONUS = 0.5; // selection score = ret + VOL_BONUS * sigma * sqrt(96)
const TRAIL_PCT = 0.05; // trailing stop from the peak close since entry
const HARD_PCT = 0.065; // hard stop below the entry fill price
const MAX_ENTRIES = 2;
const COOLDOWN = 16; // steps to wait after an exit before re-entering
const LAST_ENTRY_STEP = 260;
const FALLBACK_STEP = 252; // guarantee one filled trade from here
const SIZE_PCT: Record<Asset, number> = { ETH: 80, SOL: 95, RAY: 100 };

interface Candle {
  asset: Asset;
  t: number;
  open: number;
  close: number;
}

interface Pending {
  side: 'buy' | 'sell';
  asset: Asset;
  step: number;
  fallback: boolean;
}

const closes: Record<Asset, number[]> = { ETH: [], SOL: [], RAY: [] };
const lastCandleT: Record<Asset, number | null> = { ETH: null, SOL: null, RAY: null };
let step = -1;
let currentT: number | null = null;
let held: Asset | null = null;
let peakClose = 0;
let entryPrice = 0;
let entries = 0;
let pending: Pending | null = null;
let cooldownUntil = -1;
let fallbackStage = 0; // 0 = not tried, 1 = buy sent, 2 = done

/** Return of an asset since the first candle of the window, or null. */
function returnSinceOpen(asset: Asset): number | null {
  const c = closes[asset];
  if (c.length < 8) return null;
  return c[c.length - 1]! / c[0]! - 1;
}

/** Stdev of the last up-to-48 fifteen-minute log returns. */
function sigma(asset: Asset): number {
  const c = closes[asset];
  const n = Math.min(48, c.length - 1);
  if (n < 8) return 0;
  const rets: number[] = [];
  let mean = 0;
  for (let i = c.length - n; i < c.length; i++) {
    const r = Math.log(c[i]! / c[i - 1]!);
    rets.push(r);
    mean += r;
  }
  mean /= n;
  let variance = 0;
  for (const r of rets) variance += (r - mean) * (r - mean);
  return Math.sqrt(variance / n);
}

/** Parse one candle line; null when it is not a usable candle. */
function parseCandle(line: string): Candle | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const asset = o.asset;
  if (asset !== 'ETH' && asset !== 'SOL' && asset !== 'RAY') return null;
  if (typeof o.t !== 'number' || !Number.isFinite(o.t)) return null;
  const price = (v: unknown): number | null => {
    if (typeof v !== 'string' || !/^[0-9]+$/.test(v)) return null;
    const n = Number(v) / 1e12; // pBTC -> BTC per whole unit
    return n > 0 ? n : null;
  };
  const open = price(o.open);
  const close = price(o.close);
  if (open === null || close === null) return null;
  return { asset, t: o.t, open, close };
}

type Decision = { action: 'hold' } | { action: 'buy' | 'sell'; pct: number };
const HOLD: Decision = { action: 'hold' };

function decide(candle: Candle): Decision {
  // A repeated candle for the same asset and step, or a timestamp going
  // backwards, carries no new information: hold without touching state.
  if (lastCandleT[candle.asset] === candle.t) return HOLD;
  if (currentT !== null && candle.t < currentT) return HOLD;
  lastCandleT[candle.asset] = candle.t;
  if (candle.t !== currentT) {
    currentT = candle.t;
    step += 1;
  }
  closes[candle.asset].push(candle.close);

  // An order decided on the previous step fills at this candle's open when
  // this is the same asset; if the asset skipped a step it was rejected.
  if (pending !== null && pending.asset === candle.asset) {
    const filled = step === pending.step + 1;
    if (filled && pending.side === 'buy') {
      held = candle.asset;
      peakClose = candle.close;
      entryPrice = candle.open;
      if (!pending.fallback) entries += 1;
    } else if (filled && pending.side === 'sell') {
      held = null;
      cooldownUntil = step + COOLDOWN;
      if (pending.fallback) fallbackStage = 2;
    } else if (!filled && pending.fallback && pending.side === 'buy') {
      fallbackStage = 0; // retry the eligibility trade on a later line
    }
    pending = null;
  }

  // Exits: trailing stop, hard stop, or closing the fallback trade.
  if (held === candle.asset && pending === null) {
    if (candle.close > peakClose) peakClose = candle.close;
    const closingFallback = fallbackStage === 1 && step >= FALLBACK_STEP + 1;
    if (
      closingFallback ||
      candle.close <= peakClose * (1 - TRAIL_PCT) ||
      candle.close <= entryPrice * (1 - HARD_PCT)
    ) {
      pending = { side: 'sell', asset: candle.asset, step, fallback: closingFallback };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }
  if (held !== null || pending !== null) return HOLD;

  // Eligibility fallback: one small round trip late in the window.
  if (entries === 0 && fallbackStage === 0 && step >= FALLBACK_STEP && step <= 282) {
    if (candle.asset === 'ETH' || step >= 268) {
      fallbackStage = 1;
      pending = { side: 'buy', asset: candle.asset, step, fallback: true };
      return { action: 'buy', pct: 20 };
    }
    return HOLD;
  }

  // Entries: only the volatility-tilted leader, only once it is truly up.
  if (step < ENTRY_STEP || step > LAST_ENTRY_STEP) return HOLD;
  if (step <= cooldownUntil || entries >= MAX_ENTRIES) return HOLD;
  let best: Asset | null = null;
  let bestScore = -Infinity;
  let bestRet = -Infinity;
  for (const asset of ASSETS) {
    const ret = returnSinceOpen(asset);
    if (ret === null) continue;
    const score = ret + VOL_BONUS * sigma(asset) * Math.sqrt(96);
    if (score > bestScore) {
      bestScore = score;
      best = asset;
      bestRet = ret;
    }
  }
  if (best === candle.asset && bestRet > MIN_RET) {
    pending = { side: 'buy', asset: candle.asset, step, fallback: false };
    return { action: 'buy', pct: SIZE_PCT[candle.asset] };
  }
  return HOLD;
}

function answer(line: string): string {
  const candle = parseCandle(line);
  const decision = candle === null ? HOLD : decide(candle);
  return `${JSON.stringify(decision)}\n`;
}

// Read stdin as UTF-8 lines split on "\n"; answer every line exactly once,
// including a final line without a trailing newline, then exit at EOF.
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf('\n');
  while (idx >= 0) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    process.stdout.write(answer(line));
    idx = buffer.indexOf('\n');
  }
});
process.stdin.on('end', () => {
  if (buffer.length > 0) process.stdout.write(answer(buffer));
});
