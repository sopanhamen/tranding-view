// Live gold price feed for the trading chart.
//
// There is no free, keyless real-time XAUUSD stream, and the MT5 API has no
// candle endpoint, so the chart tracks PAX Gold (PAXG/USDT, one token = one
// troy ounce held in custody) from Binance's public market-data endpoints. It
// follows spot gold within a few dollars but also trades at weekends, when
// XAUUSD is closed. If Binance is unreachable the feed falls back to a clearly
// labelled simulated random walk so the page stays usable.

export interface Bar {
  time: number // bar open, UTC seconds
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface Quote {
  bid: number
  ask: number
  last: number
  time: number
}

export interface DayStats {
  open: number
  high: number
  low: number
}

export type FeedStatus = 'connecting' | 'live' | 'reconnecting' | 'simulated'

export interface Timeframe {
  id: string
  label: string
  interval: string
  seconds: number
}

export const CHART_TIMEFRAMES: Timeframe[] = [
  { id: 'M1', label: '1m', interval: '1m', seconds: 60 },
  { id: 'M5', label: '5m', interval: '5m', seconds: 300 },
  { id: 'M15', label: '15m', interval: '15m', seconds: 900 },
  { id: 'M30', label: '30m', interval: '30m', seconds: 1800 },
  { id: 'H1', label: '1h', interval: '1h', seconds: 3600 },
  { id: 'H4', label: '4h', interval: '4h', seconds: 14400 },
  { id: 'D1', label: '1D', interval: '1d', seconds: 86400 },
]

const SOURCE = 'PAXGUSDT'
const REST = ['https://data-api.binance.vision', 'https://api.binance.com']
const SOCKETS = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443']
const HISTORY_LIMIT = 1000
// Coalesce bursts of trades into one chart/engine update.
const FLUSH_MS = 60

export interface FeedHandlers {
  history(bars: Bar[]): void
  bar(bar: Bar): void
  quote(quote: Quote): void
  stats(stats: DayStats): void
  status(status: FeedStatus): void
}

async function fetchHistory(tf: Timeframe): Promise<Bar[]> {
  let lastError: unknown
  for (const base of REST) {
    try {
      const url = `${base}/api/v3/klines?symbol=${SOURCE}&interval=${tf.interval}&limit=${HISTORY_LIMIT}`
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const rows: (string | number)[][] = await res.json()
      return rows.map((r) => ({
        time: Math.floor(Number(r[0]) / 1000),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
      }))
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

// The fields read from Binance's kline, aggTrade, bookTicker and miniTicker frames.
interface StreamFrame {
  stream: string
  data: {
    a?: string
    b?: string
    p?: string
    q?: string
    T?: number
    o?: string
    h?: string
    l?: string
    k?: { t: number; o: string; h: string; l: string; c: string; v: string }
  }
}

export class MarketFeed {
  private tf: Timeframe = CHART_TIMEFRAMES[0]!
  private epoch = 0
  private ws: WebSocket | null = null
  private socketIndex = 0
  private retries = 0
  private retryTimer?: ReturnType<typeof setTimeout>
  private simTimer?: ReturnType<typeof setInterval>
  private flushTimer?: ReturnType<typeof setTimeout>
  private last: Bar | null = null
  private quote: Quote = { bid: NaN, ask: NaN, last: NaN, time: 0 }
  private dirtyBar = false
  private dirtyQuote = false

  constructor(private h: FeedHandlers) {}

  async start(tf: Timeframe) {
    const epoch = ++this.epoch
    this.teardown()
    this.tf = tf
    this.last = null
    this.h.status('connecting')
    const bars = await fetchHistory(tf).catch(() => null)
    if (epoch !== this.epoch) return
    if (!bars?.length) return this.simulate(epoch)
    this.last = { ...bars.at(-1)! }
    this.h.history(bars)
    this.connect(epoch)
  }

  stop() {
    this.epoch++
    this.teardown()
  }

  private teardown() {
    clearTimeout(this.retryTimer)
    clearInterval(this.simTimer)
    clearTimeout(this.flushTimer)
    this.flushTimer = undefined
    if (this.ws) {
      this.ws.onclose = null
      this.ws.onerror = null
      this.ws.onmessage = null
      this.ws.close()
      this.ws = null
    }
  }

  // ---- Live socket ---------------------------------------------------------

  private connect(epoch: number) {
    const s = SOURCE.toLowerCase()
    const streams = [`${s}@kline_${this.tf.interval}`, `${s}@aggTrade`, `${s}@bookTicker`, `${s}@miniTicker`]
    const base = SOCKETS[this.socketIndex % SOCKETS.length]
    const ws = new WebSocket(`${base}/stream?streams=${streams.join('/')}`)
    this.ws = ws
    ws.onopen = () => {
      if (epoch !== this.epoch) return
      this.retries = 0
      this.h.status('live')
    }
    ws.onmessage = (event) => {
      if (epoch !== this.epoch) return
      try {
        this.onMessage(JSON.parse(event.data))
      } catch {
        /* ignore malformed frames */
      }
    }
    ws.onerror = () => ws.close()
    ws.onclose = () => {
      if (epoch !== this.epoch) return
      this.ws = null
      this.h.status('reconnecting')
      this.socketIndex++
      const delay = Math.min(30_000, 1000 * 2 ** this.retries++)
      this.retryTimer = setTimeout(() => this.resume(epoch), delay)
    }
  }

  // After a drop, refill the gap from REST before listening again.
  private async resume(epoch: number) {
    const bars = await fetchHistory(this.tf).catch(() => null)
    if (epoch !== this.epoch) return
    if (bars?.length) {
      this.last = { ...bars.at(-1)! }
      this.h.history(bars)
    }
    this.connect(epoch)
  }

  private onMessage(msg: StreamFrame) {
    const { stream, data } = msg
    if (stream.endsWith('@bookTicker')) {
      this.quote.bid = Number(data.b)
      this.quote.ask = Number(data.a)
      this.dirtyQuote = true
    } else if (stream.endsWith('@aggTrade')) {
      this.applyTrade(Number(data.p), Number(data.q), Number(data.T))
    } else if (stream.includes('@kline_')) {
      const k = data.k!
      const bar: Bar = {
        time: Math.floor(Number(k.t) / 1000),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v),
      }
      // The kline is authoritative for its bar; never step backwards.
      if (!this.last || bar.time >= this.last.time) {
        this.last = bar
        this.dirtyBar = true
      }
    } else if (stream.endsWith('@miniTicker')) {
      this.h.stats({ open: Number(data.o), high: Number(data.h), low: Number(data.l) })
    }
    this.schedule()
  }

  // Build the forming bar tick by tick so the chart moves with every trade.
  private applyTrade(price: number, qty: number, ms: number) {
    if (!Number.isFinite(price)) return
    const t = Math.floor(ms / 1000 / this.tf.seconds) * this.tf.seconds
    const last = this.last
    if (!last || t > last.time) {
      this.last = { time: t, open: price, high: price, low: price, close: price, volume: qty }
    } else if (t === last.time) {
      this.last = {
        ...last,
        high: Math.max(last.high, price),
        low: Math.min(last.low, price),
        close: price,
        volume: last.volume + qty,
      }
    } else return
    this.quote.last = price
    this.dirtyBar = true
    this.dirtyQuote = true
  }

  private schedule() {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, FLUSH_MS)
  }

  private flush() {
    if (this.dirtyBar && this.last) this.h.bar({ ...this.last })
    if (this.dirtyQuote) {
      const q = this.quote
      const last = Number.isFinite(q.last) ? q.last : (this.last?.close ?? NaN)
      this.h.quote({
        bid: Number.isFinite(q.bid) ? q.bid : last,
        ask: Number.isFinite(q.ask) ? q.ask : last,
        last,
        time: Date.now(),
      })
    }
    this.dirtyBar = this.dirtyQuote = false
  }

  // ---- Simulated fallback --------------------------------------------------

  private simulate(epoch: number) {
    this.h.status('simulated')
    const tf = this.tf
    const now = Math.floor(Date.now() / 1000 / tf.seconds) * tf.seconds
    const step = 0.9 * Math.sqrt(tf.seconds / 60)
    const bars: Bar[] = []
    let price = 4200
    for (let i = 500; i >= 0; i--) {
      const open = price
      let high = open
      let low = open
      for (let j = 0; j < 4; j++) {
        price += gauss() * step * 0.5
        high = Math.max(high, price)
        low = Math.min(low, price)
      }
      bars.push({ time: now - i * tf.seconds, open, high, low, close: price, volume: 50 + Math.random() * 200 })
    }
    this.last = { ...bars.at(-1)! }
    this.h.history(bars)
    const open = bars.at(-1)!.close
    this.h.stats({ open, high: Math.max(...bars.slice(-200).map((b) => b.high)), low: Math.min(...bars.slice(-200).map((b) => b.low)) })
    this.simTimer = setInterval(() => {
      if (epoch !== this.epoch) return
      price += gauss() * 0.18
      const spread = 0.12 + Math.random() * 0.1
      this.quote.bid = price - spread
      this.quote.ask = price + spread
      this.applyTrade(price, Math.random() * 2, Date.now())
      this.flush()
    }, 400)
  }
}

function gauss() {
  const u = 1 - Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random())
}
