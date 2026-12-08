<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { MarketFeed, CHART_TIMEFRAMES, type Bar, type DayStats, type FeedStatus, type Timeframe } from '~/utils/feed'
import { usePaperTrading, pnlAt, SYMBOL, type Side } from '~/composables/usePaperTrading'
import { useWorkspace } from '~/composables/useWorkspace'
import { money, signed, uuid } from '~/utils/format'
import type { ChartLine, ChartMarker } from '~/components/trade/Chart.vue'

// Live XAUUSD chart with a paper-trading ticket: market and pending orders,
// draggable SL/TP/entry lines, and positions / orders / history below.

const { book, quote, ticket, onQuote, modify } = usePaperTrading()
const { toast } = useWorkspace()

const PREFS_KEY = 'aurum.chart.v1'
const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
  } catch {
    return {}
  }
})()

const tf = ref<Timeframe>(CHART_TIMEFRAMES.find((t) => t.id === prefs.tf) ?? CHART_TIMEFRAMES[1]!)
const indicators = reactive({ ema20: true, ema50: true, volume: true, ...prefs.indicators })
const drawings = reactive<{ id: string; price: number }[]>(prefs.drawings ?? [])
const tool = ref<'cursor' | 'hline'>('cursor')
const bookCollapsed = ref(!!prefs.bookCollapsed)

watch(
  [tf, indicators, drawings, bookCollapsed],
  () => localStorage.setItem(PREFS_KEY, JSON.stringify({ tf: tf.value.id, indicators, drawings, bookCollapsed: bookCollapsed.value })),
  { deep: true },
)

// ---- Feed --------------------------------------------------------------------

const chart = useTemplateRef<{ setHistory(bars: Bar[]): void; update(bar: Bar): void; fit(): void }>('chart')
const status = ref<FeedStatus>('connecting')
const day = ref<DayStats | null>(null)
const tick = ref<'up' | 'down' | ''>('')

const feed = new MarketFeed({
  history: (bars) => chart.value?.setHistory(bars),
  bar: (bar) => chart.value?.update(bar),
  quote: (q) => {
    if (Number.isFinite(quote.last) && q.last !== quote.last) tick.value = q.last > quote.last ? 'up' : 'down'
    onQuote(q)
  },
  stats: (s) => (day.value = s),
  status: (s) => (status.value = s),
})

const STATUS = {
  connecting: { text: 'Connecting', tone: 'amber' },
  live: { text: 'Live', tone: 'green' },
  reconnecting: { text: 'Reconnecting', tone: 'amber' },
  simulated: { text: 'Simulated', tone: 'red' },
} as const

onMounted(() => feed.start(tf.value))
onBeforeUnmount(() => feed.stop())
watch(tf, (t) => feed.start(t))

const dayChange = computed(() => {
  if (!day.value || !Number.isFinite(quote.last)) return null
  const chg = quote.last - day.value.open
  return { chg, pct: (chg / day.value.open) * 100 }
})

// ---- Chart lines ---------------------------------------------------------------

const C = {
  buy: '#4a8cff',
  sell: '#f0646c',
  tp: '#62cfa2',
  sl: '#f0868c',
  draftBuy: 'rgba(74,140,255,.7)',
  draftSell: 'rgba(240,100,108,.7)',
  draftTp: 'rgba(98,207,162,.65)',
  draftSl: 'rgba(240,134,140,.65)',
  drawing: '#7d8693',
}

// Live price of a line while it is being dragged, before it is committed.
const override = ref<{ id: string; price: number } | null>(null)
const at = (id: string, price: number) => (override.value?.id === id ? override.value.price : price)
const num = (s: string) => (String(s).trim() === '' ? NaN : Number(s))
const upper = (s: Side) => s.toUpperCase()

const lines = computed<ChartLine[]>(() => {
  const out: ChartLine[] = []
  for (const p of book.positions) {
    const px = p.side === 'buy' ? quote.bid : quote.ask
    const f = Number.isFinite(px) ? pnlAt(p.side, p.lots, p.entry, px) : 0
    out.push({ id: `pos:${p.id}:entry`, price: p.entry, color: C[p.side], width: 2, title: `${upper(p.side)} ${p.lots.toFixed(2)}  ${signed(f)}` })
    if (p.tp != null) {
      const price = at(`pos:${p.id}:tp`, p.tp)
      out.push({ id: `pos:${p.id}:tp`, price, color: C.tp, style: 'dashed', draggable: true, title: `TP #${p.ticket}  ${signed(pnlAt(p.side, p.lots, p.entry, price))}` })
    }
    if (p.sl != null) {
      const price = at(`pos:${p.id}:sl`, p.sl)
      out.push({ id: `pos:${p.id}:sl`, price, color: C.sl, style: 'dashed', draggable: true, title: `SL #${p.ticket}  ${signed(pnlAt(p.side, p.lots, p.entry, price))}` })
    }
  }
  for (const o of book.orders) {
    const entry = at(`ord:${o.id}:price`, o.price)
    out.push({ id: `ord:${o.id}:price`, price: entry, color: C[o.side], style: 'dotted', width: 2, draggable: true, title: `${upper(o.side)} ${o.kind.toUpperCase()} ${o.lots.toFixed(2)}` })
    if (o.tp != null) out.push({ id: `ord:${o.id}:tp`, price: at(`ord:${o.id}:tp`, o.tp), color: C.tp, style: 'dotted', draggable: true, title: `TP #${o.ticket}` })
    if (o.sl != null) out.push({ id: `ord:${o.id}:sl`, price: at(`ord:${o.id}:sl`, o.sl), color: C.sl, style: 'dotted', draggable: true, title: `SL #${o.ticket}` })
  }
  // Ticket preview: what the order would look like if submitted now.
  const lots = num(ticket.lots)
  const entry = ticket.kind === 'market' ? (ticket.side === 'buy' ? quote.ask : quote.bid) : num(ticket.price)
  const est = (price: number) => (Number.isFinite(lots) && Number.isFinite(entry) ? `  ${signed(pnlAt(ticket.side, lots, entry, price))}` : '')
  if (ticket.kind !== 'market' && Number.isFinite(entry))
    out.push({ id: 'draft:price', price: entry, color: ticket.side === 'buy' ? C.draftBuy : C.draftSell, style: 'dashed', draggable: true, title: `${upper(ticket.side)} ${ticket.kind.toUpperCase()} (ticket)` })
  if (ticket.useTp && Number.isFinite(num(ticket.tp)))
    out.push({ id: 'draft:tp', price: num(ticket.tp), color: C.draftTp, style: 'dashed', draggable: true, title: `TP (ticket)${est(num(ticket.tp))}` })
  if (ticket.useSl && Number.isFinite(num(ticket.sl)))
    out.push({ id: 'draft:sl', price: num(ticket.sl), color: C.draftSl, style: 'dashed', draggable: true, title: `SL (ticket)${est(num(ticket.sl))}` })
  for (const d of drawings) out.push({ id: `hl:${d.id}`, price: d.price, color: C.drawing, draggable: true })
  return out
})

const markers = computed<ChartMarker[]>(() => {
  const out: ChartMarker[] = []
  for (const p of book.positions) out.push({ time: p.openedAt, side: p.side, kind: 'entry', text: `${p.side === 'buy' ? 'Buy' : 'Sell'} ${p.lots.toFixed(2)}` })
  for (const t of book.history.slice(0, 60)) {
    out.push({ time: t.openedAt, side: t.side, kind: 'entry', text: `${t.side === 'buy' ? 'Buy' : 'Sell'} ${t.lots.toFixed(2)}` })
    out.push({ time: t.closedAt, side: t.side, kind: 'exit', text: t.reason === 'manual' ? 'Close' : t.reason.toUpperCase() })
  }
  return out
})

// ---- Chart interaction -----------------------------------------------------------

const picking = computed(() => tool.value === 'hline' || ticket.kind !== 'market')

function kindFor(side: Side, price: number): 'limit' | 'stop' {
  return side === 'buy' ? (price < quote.ask ? 'limit' : 'stop') : price > quote.bid ? 'limit' : 'stop'
}

function onPick(price: number) {
  if (tool.value === 'hline') {
    drawings.push({ id: uuid(), price })
    tool.value = 'cursor'
    return
  }
  if (ticket.kind === 'market') return
  ticket.price = price.toFixed(2)
  ticket.kind = kindFor(ticket.side, price)
}

function onLineMove(id: string, price: number) {
  const [scope, key, field] = id.split(':') as [string, string, string]
  if (scope === 'draft') {
    if (field === 'price') {
      ticket.price = price.toFixed(2)
      ticket.kind = kindFor(ticket.side, price)
    } else ticket[field as 'sl' | 'tp'] = price.toFixed(2)
  } else if (scope === 'hl') {
    const d = drawings.find((x) => x.id === key)
    if (d) d.price = price
  } else override.value = { id, price }
}

function onLineDrop(id: string, price: number) {
  const [scope, key, field] = id.split(':') as [string, string, string]
  if (scope === 'pos' || scope === 'ord') {
    const error = modify(scope, key, field as 'sl' | 'tp' | 'price', price)
    if (error) toast(error)
  }
  override.value = null
}

function toggleIndicator(key: 'ema20' | 'ema50' | 'volume') {
  indicators[key] = !indicators[key]
}
</script>

<template>
  <div class="tv-page" :class="{ 'book-collapsed': bookCollapsed }">
    <!-- Top toolbar -->
    <div class="tv-toolbar">
      <div class="tv-symbol">
        <span class="tv-symbol-mark">Au</span>
        <div>
          <b>{{ SYMBOL }}</b>
          <small class="subtle">Gold · CFD</small>
        </div>
      </div>
      <span class="badge tv-status" :class="STATUS[status].tone" :title="status === 'simulated' ? 'The live feed is unreachable. Prices are a random walk.' : 'Live gold price from PAXG/USDT (Binance)'">
        <span class="dot" :class="{ pulse: status === 'live' }" />{{ STATUS[status].text }}
      </span>
      <div class="tv-divider" />
      <div class="tv-tfs" role="group" aria-label="Timeframe">
        <button v-for="t in CHART_TIMEFRAMES" :key="t.id" type="button" :class="{ active: tf.id === t.id }" :aria-pressed="tf.id === t.id" @click="tf = t">{{ t.label }}</button>
      </div>
      <div class="tv-divider" />
      <div class="tv-tfs" role="group" aria-label="Indicators">
        <button type="button" :class="{ active: indicators.ema20 }" :aria-pressed="indicators.ema20" @click="toggleIndicator('ema20')">EMA 20</button>
        <button type="button" :class="{ active: indicators.ema50 }" :aria-pressed="indicators.ema50" @click="toggleIndicator('ema50')">EMA 50</button>
        <button type="button" :class="{ active: indicators.volume }" :aria-pressed="indicators.volume" @click="toggleIndicator('volume')">Vol</button>
      </div>
      <div class="tv-quote">
        <b class="num tv-last" :class="tick">{{ money(quote.last) }}</b>
        <span v-if="dayChange" class="num small" :class="dayChange.chg >= 0 ? 'positive' : 'negative'">
          {{ dayChange.chg >= 0 ? '+' : '' }}{{ money(dayChange.chg) }} ({{ dayChange.chg >= 0 ? '+' : '' }}{{ dayChange.pct.toFixed(2) }}%)
        </span>
        <span v-if="day" class="num small subtle tv-range">24h L {{ money(day.low) }} · H {{ money(day.high) }}</span>
      </div>
    </div>

    <!-- Left tool rail -->
    <div class="tv-rail" role="toolbar" aria-label="Chart tools" aria-orientation="vertical">
      <button type="button" :class="{ active: tool === 'cursor' }" title="Crosshair" aria-label="Crosshair" @click="tool = 'cursor'"><Icon name="crosshair" /></button>
      <button type="button" :class="{ active: tool === 'hline' }" title="Horizontal line — click the chart to place" aria-label="Horizontal line" @click="tool = tool === 'hline' ? 'cursor' : 'hline'"><Icon name="line" /></button>
      <button type="button" title="Remove drawings" aria-label="Remove drawings" :disabled="!drawings.length" @click="drawings.splice(0)"><Icon name="close" /></button>
      <span class="tv-rail-sep" />
      <button type="button" title="Reset chart view" aria-label="Reset chart view" @click="chart?.fit()"><Icon name="expand" /></button>
    </div>

    <!-- Chart -->
    <div class="tv-stage">
      <TradeChart
        ref="chart"
        :timeframe="tf"
        :lines="lines"
        :markers="markers"
        :indicators="indicators"
        :picking="picking"
        :symbol="SYMBOL"
        :source="status === 'simulated' ? 'Simulated' : 'PAXG/USDT feed'"
        @pick="onPick"
        @line-move="onLineMove"
        @line-drop="onLineDrop"
      />
    </div>

    <!-- Positions / orders / history -->
    <TradeBook v-model:collapsed="bookCollapsed" class="tv-bottom" />

    <!-- Order ticket -->
    <TradeTicket class="tv-side-panel" />
  </div>
</template>
