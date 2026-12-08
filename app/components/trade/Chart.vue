<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Bar, Timeframe } from '~/utils/feed'
import { money } from '~/utils/format'

// Candlestick chart (TradingView Lightweight Charts) with volume, EMAs, an OHLC
// legend, price lines that can be dragged, and click-to-pick a price.

export interface ChartLine {
  id: string
  price: number
  color: string
  title?: string
  style?: 'solid' | 'dashed' | 'dotted'
  width?: 1 | 2
  draggable?: boolean
}

export interface ChartMarker {
  time: number // ms
  side: 'buy' | 'sell'
  kind: 'entry' | 'exit'
  text?: string
}

const props = defineProps<{
  timeframe: Timeframe
  lines: ChartLine[]
  markers: ChartMarker[]
  indicators: { ema20: boolean; ema50: boolean; volume: boolean }
  picking?: boolean
  symbol: string
  source: string
}>()

const emit = defineEmits<{
  pick: [price: number]
  'line-move': [id: string, price: number]
  'line-drop': [id: string, price: number]
}>()

const UP = '#62cfa2'
const DOWN = '#f0868c'
const TZ = 'Asia/Bangkok'
const STYLE = { solid: LineStyle.Solid, dashed: LineStyle.Dashed, dotted: LineStyle.Dotted }

const host = ref<HTMLDivElement>()
let chart: IChartApi | null = null
let candles: ISeriesApi<'Candlestick'> | null = null
let volume: ISeriesApi<'Histogram'> | null = null
let ema20: ISeriesApi<'Line'> | null = null
let ema50: ISeriesApi<'Line'> | null = null
let markerApi: ISeriesMarkersPluginApi<Time> | null = null
const priceLines = new Map<string, IPriceLine>()

// Plain arrays: the chart owns the data, Vue only sees the legend.
let bars: Bar[] = []
let e20: number[] = []
let e50: number[] = []

const hovered = ref<Bar | null>(null)
const lastBar = ref<Bar | null>(null)
const prevClose = ref<number | null>(null)
const now = ref(Date.now())

// ---- Time formatting (UTC+7, like the rest of the workspace) -----------------

const df = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: TZ })
const F = {
  year: df({ year: 'numeric' }),
  month: df({ month: 'short' }),
  day: df({ day: 'numeric', month: 'short' }),
  time: df({ hour: '2-digit', minute: '2-digit' }),
  seconds: df({ hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  full: df({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }),
}
const asDate = (t: Time) => new Date((t as number) * 1000)

function tickMark(time: Time, type: TickMarkType) {
  const d = asDate(time)
  switch (type) {
    case TickMarkType.Year:
      return F.year.format(d)
    case TickMarkType.Month:
      return F.month.format(d)
    case TickMarkType.DayOfMonth:
      return F.day.format(d)
    case TickMarkType.TimeWithSeconds:
      return F.seconds.format(d)
    default:
      return F.time.format(d)
  }
}

// ---- Indicators ----------------------------------------------------------------

const emaNext = (prev: number | undefined, close: number, period: number) =>
  prev === undefined ? close : close * (2 / (period + 1)) + prev * (1 - 2 / (period + 1))

function emaSeries(period: number) {
  const out: number[] = []
  bars.forEach((b, i) => out.push(emaNext(out[i - 1], b.close, period)))
  return out
}

const emaPoints = (values: number[], period: number) =>
  values.slice(period - 1).map((value, i) => ({ time: bars[i + period - 1]!.time as UTCTimestamp, value }))

const volumePoint = (b: Bar) => ({
  time: b.time as UTCTimestamp,
  value: b.volume,
  color: b.close >= b.open ? 'rgba(98,207,162,.28)' : 'rgba(240,134,140,.28)',
})
const candlePoint = (b: Bar) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })

// ---- Data API (called by the page as the feed delivers) ------------------------

function setHistory(next: Bar[]) {
  if (!candles) return
  const resetView = !bars.length || bars[0]!.time !== next[0]?.time
  bars = next.map((b) => ({ ...b }))
  candles.setData(bars.map(candlePoint))
  volume!.setData(bars.map(volumePoint))
  e20 = emaSeries(20)
  e50 = emaSeries(50)
  ema20!.setData(emaPoints(e20, 20))
  ema50!.setData(emaPoints(e50, 50))
  lastBar.value = bars.at(-1) ?? null
  prevClose.value = bars.at(-2)?.close ?? null
  if (resetView) chart!.timeScale().scrollToRealTime()
  syncMarkers()
}

function update(bar: Bar) {
  if (!candles || !bars.length) return
  const last = bars.at(-1)!
  if (bar.time < last.time) return
  const i = bar.time === last.time ? bars.length - 1 : bars.length
  bars[i] = { ...bar }
  e20[i] = emaNext(e20[i - 1], bar.close, 20)
  e50[i] = emaNext(e50[i - 1], bar.close, 50)
  e20.length = e50.length = bars.length
  candles.update(candlePoint(bar))
  volume!.update(volumePoint(bar))
  if (i >= 19) ema20!.update({ time: bar.time as UTCTimestamp, value: e20[i]! })
  if (i >= 49) ema50!.update({ time: bar.time as UTCTimestamp, value: e50[i]! })
  lastBar.value = bars[i]!
  prevClose.value = bars[i - 1]?.close ?? null
}

function fit() {
  chart?.timeScale().resetTimeScale()
  chart?.priceScale('right').applyOptions({ autoScale: true })
  chart?.timeScale().scrollToRealTime()
}

defineExpose({ setHistory, update, fit })

// ---- Legend ----------------------------------------------------------------------

const legend = computed(() => {
  const b = hovered.value ?? lastBar.value
  if (!b) return null
  const i = hovered.value ? bars.findIndex((x) => x.time === b.time) : bars.length - 1
  const prev = i > 0 ? bars[i - 1]!.close : (prevClose.value ?? b.open)
  const chg = b.close - prev
  return { ...b, chg, pct: prev ? (chg / prev) * 100 : 0, up: b.close >= b.open, ema20: e20[i], ema50: e50[i] }
})

const countdown = computed(() => {
  const s = props.timeframe.seconds
  const left = Math.max(0, s - (Math.floor(now.value / 1000) % s))
  const h = Math.floor(left / 3600)
  const m = Math.floor((left % 3600) / 60)
  const sec = left % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
})

function onCrosshair(param: MouseEventParams<Time>) {
  if (!param.time || !param.point || !candles) {
    hovered.value = null
    return
  }
  const d = param.seriesData.get(candles) as { open: number; high: number; low: number; close: number } | undefined
  hovered.value = d ? { time: param.time as number, open: d.open, high: d.high, low: d.low, close: d.close, volume: 0 } : null
}

// ---- Price lines ---------------------------------------------------------------

function syncLines() {
  if (!candles) return
  const seen = new Set<string>()
  for (const l of props.lines) {
    if (!Number.isFinite(l.price)) continue
    seen.add(l.id)
    const opts = {
      price: l.price,
      color: l.color,
      lineWidth: l.width ?? 1,
      lineStyle: STYLE[l.style ?? 'solid'],
      axisLabelVisible: true,
      title: l.title ?? '',
    }
    const existing = priceLines.get(l.id)
    if (existing) existing.applyOptions(opts)
    else priceLines.set(l.id, candles.createPriceLine(opts))
  }
  for (const [id, line] of priceLines) {
    if (seen.has(id)) continue
    candles.removePriceLine(line)
    priceLines.delete(id)
  }
}

// ---- Markers ---------------------------------------------------------------------

function syncMarkers() {
  if (!markerApi || !bars.length) return
  const s = props.timeframe.seconds
  const first = bars[0]!.time
  const list: SeriesMarker<Time>[] = props.markers
    .map((m) => ({ ...m, t: Math.floor(m.time / 1000 / s) * s }))
    .filter((m) => m.t >= first)
    .sort((a, b) => a.t - b.t)
    .map((m) => {
      const buyish = m.kind === 'entry' ? m.side === 'buy' : m.side === 'sell'
      return {
        time: m.t as UTCTimestamp,
        position: buyish ? 'belowBar' : 'aboveBar',
        color: m.kind === 'entry' ? (m.side === 'buy' ? '#4a8cff' : '#f0646c') : '#9ca4b0',
        shape: m.kind === 'entry' ? (buyish ? 'arrowUp' : 'arrowDown') : 'circle',
        text: m.text,
        size: 1,
      } as SeriesMarker<Time>
    })
  markerApi.setMarkers(list)
}

// ---- Dragging lines and picking prices ---------------------------------------------

const HIT_PX = 6
let drag: { id: string; price: number } | null = null
let justDragged = false
const lineHover = ref(false)
const dragging = ref(false)

function localY(e: PointerEvent) {
  return e.clientY - host.value!.getBoundingClientRect().top
}

function hitTest(e: PointerEvent): ChartLine | null {
  if (!candles || !chart) return null
  const x = e.clientX - host.value!.getBoundingClientRect().left
  if (x > chart.timeScale().width()) return null // over the price axis
  const y = localY(e)
  let best: ChartLine | null = null
  let bestDist = HIT_PX
  for (const l of props.lines) {
    if (!l.draggable) continue
    const ly = candles.priceToCoordinate(l.price)
    if (ly == null) continue
    const d = Math.abs(ly - y)
    if (d <= bestDist) {
      best = l
      bestDist = d
    }
  }
  return best
}

const priceAt = (y: number) => {
  const p = candles?.coordinateToPrice(y)
  return p == null ? null : Math.round(p * 100) / 100
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  const hit = hitTest(e)
  if (!hit) return
  drag = { id: hit.id, price: hit.price }
  dragging.value = true
  chart!.applyOptions({ handleScroll: false, handleScale: false })
  host.value!.setPointerCapture(e.pointerId)
  // Suppress the chart's own mousedown (pan) for this gesture.
  e.preventDefault()
  e.stopPropagation()
}

function onPointerMove(e: PointerEvent) {
  if (drag) {
    const p = priceAt(localY(e))
    if (p != null && p !== drag.price) {
      drag.price = p
      emit('line-move', drag.id, p)
    }
    return
  }
  if (e.pointerType === 'mouse') lineHover.value = !!hitTest(e)
}

function onPointerUp(e: PointerEvent) {
  if (!drag) return
  emit('line-drop', drag.id, drag.price)
  drag = null
  dragging.value = false
  justDragged = true
  setTimeout(() => (justDragged = false), 0)
  chart!.applyOptions({ handleScroll: true, handleScale: true })
  if (host.value!.hasPointerCapture(e.pointerId)) host.value!.releasePointerCapture(e.pointerId)
}

function onClick(param: MouseEventParams<Time>) {
  if (justDragged || !param.point || drag) return
  const p = priceAt(param.point.y)
  if (p != null) emit('pick', p)
}

// ---- Lifecycle ---------------------------------------------------------------------

let clock: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  const el = host.value!
  chart = createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: '#14171b' },
      textColor: '#9ca4b0',
      fontSize: 11,
      fontFamily: getComputedStyle(document.body).fontFamily,
    },
    grid: {
      vertLines: { color: 'rgba(44,49,56,.45)' },
      horzLines: { color: 'rgba(44,49,56,.45)' },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: '#7d8693', labelBackgroundColor: '#2c3138', style: LineStyle.Dashed },
      horzLine: { color: '#7d8693', labelBackgroundColor: '#2c3138', style: LineStyle.Dashed },
    },
    rightPriceScale: { borderColor: '#2c3138', scaleMargins: { top: 0.1, bottom: 0.2 } },
    timeScale: {
      borderColor: '#2c3138',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 10,
      barSpacing: 8,
      tickMarkFormatter: tickMark,
    },
    localization: {
      timeFormatter: (t: Time) => F.full.format(asDate(t)),
      priceFormatter: (p: number) => p.toFixed(2),
    },
  })
  candles = chart.addSeries(CandlestickSeries, {
    upColor: UP,
    downColor: DOWN,
    borderVisible: false,
    wickUpColor: UP,
    wickDownColor: DOWN,
    priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
  })
  volume = chart.addSeries(HistogramSeries, {
    priceScaleId: 'volume',
    priceFormat: { type: 'volume' },
    lastValueVisible: false,
    priceLineVisible: false,
  })
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
  const lineOpts = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false } as const
  ema20 = chart.addSeries(LineSeries, { ...lineOpts, color: '#e3bc6a' })
  ema50 = chart.addSeries(LineSeries, { ...lineOpts, color: '#8fa8ff' })
  markerApi = createSeriesMarkers(candles, [])

  chart.subscribeCrosshairMove(onCrosshair)
  chart.subscribeClick(onClick)
  el.addEventListener('pointerdown', onPointerDown, true)
  el.addEventListener('pointermove', onPointerMove, true)
  el.addEventListener('pointerup', onPointerUp, true)
  el.addEventListener('pointercancel', onPointerUp, true)
  applyIndicators()
  syncLines()
  clock = setInterval(() => (now.value = Date.now()), 1000)
})

onBeforeUnmount(() => {
  clearInterval(clock)
  chart?.remove()
  chart = candles = volume = ema20 = ema50 = null
  markerApi = null
  priceLines.clear()
})

function applyIndicators() {
  ema20?.applyOptions({ visible: props.indicators.ema20 })
  ema50?.applyOptions({ visible: props.indicators.ema50 })
  volume?.applyOptions({ visible: props.indicators.volume })
}

watch(() => props.lines, syncLines, { deep: true })
watch(() => [props.markers, props.timeframe], syncMarkers, { deep: true })
watch(() => props.indicators, applyIndicators, { deep: true })
</script>

<template>
  <div class="tv-chart" :class="{ 'is-picking': picking, 'line-hover': lineHover, 'is-dragging': dragging }">
    <div ref="host" class="tv-chart-host" />
    <div v-if="legend" class="tv-legend" aria-live="off">
      <div class="tv-legend-row">
        <b>{{ symbol }}</b><span class="subtle">· {{ timeframe.label }} · {{ source }}</span>
        <span class="ohlc">
          <span>O<i :class="legend.up ? 'up' : 'down'">{{ money(legend.open) }}</i></span>
          <span>H<i :class="legend.up ? 'up' : 'down'">{{ money(legend.high) }}</i></span>
          <span>L<i :class="legend.up ? 'up' : 'down'">{{ money(legend.low) }}</i></span>
          <span>C<i :class="legend.up ? 'up' : 'down'">{{ money(legend.close) }}</i></span>
          <i :class="legend.chg >= 0 ? 'up' : 'down'">{{ legend.chg >= 0 ? '+' : '' }}{{ money(legend.chg) }} ({{ legend.chg >= 0 ? '+' : '' }}{{ legend.pct.toFixed(2) }}%)</i>
        </span>
      </div>
      <div v-if="indicators.ema20 || indicators.ema50" class="tv-legend-row small">
        <span v-if="indicators.ema20">EMA 20 <i style="color: #e3bc6a">{{ money(legend.ema20) }}</i></span>
        <span v-if="indicators.ema50">EMA 50 <i style="color: #8fa8ff">{{ money(legend.ema50) }}</i></span>
        <span class="subtle">Bar closes in <i class="num">{{ countdown }}</i></span>
      </div>
      <div v-else class="tv-legend-row small"><span class="subtle">Bar closes in <i class="num">{{ countdown }}</i></span></div>
    </div>
    <div v-if="picking" class="tv-pick-hint"><Icon name="crosshair" /> Click the chart to set the price</div>
  </div>
</template>
