<script setup lang="ts">
import { computed } from 'vue'
import { money, humanize } from '~/utils/format'

// Data quality gate and the indicator features of the primary and trend
// timeframes, exactly as the strategies see them. Measurements, not signals.
const props = defineProps<{ features: any }>()

const f = computed(() => props.features ?? {})
const quality = computed(() => f.value.data_quality ?? {})
const frames = computed(() => [f.value.timeframe, f.value.trend_timeframe].filter(Boolean) as string[])
const fixed = (v: unknown, d = 1) => (v != null && Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—')

const ROWS: [string, string, (v: any) => string][] = [
  ['Close', 'close', (v) => money(v)],
  ['EMA20', 'ema20', (v) => money(v)],
  ['EMA50', 'ema50', (v) => money(v)],
  ['EMA200', 'ema200', (v) => money(v)],
  ['RSI14', 'rsi14', (v) => fixed(v)],
  ['ATR14', 'atr14', (v) => fixed(v, 2)],
  ['ADX14', 'adx14', (v) => fixed(v)],
  ['BB %B', 'bb20_percent_b', (v) => fixed(v, 2)],
  ['BB width pct.', 'bb20_bandwidth_percentile', (v) => fixed(v, 0)],
  ['Trend', 'trend', (v) => v ?? '—'],
  ['Strength', 'trend_strength', (v) => (v ? humanize(v) : '—')],
  ['Momentum', 'momentum', (v) => (v ? humanize(v) : '—')],
  ['Volatility', 'volatility', (v) => (v ? humanize(v) : '—')],
]
</script>

<template>
  <div class="stack">
    <section class="panel">
      <div class="panel-head"><h2>Data quality</h2><Badge :value="quality.status ?? null" /></div>
      <div class="panel-body">
        <div v-for="tf in frames" :key="tf" class="quality-row">
          <div>
            <b class="num">{{ tf }}</b>
            <small>{{ quality.timeframes?.[tf]?.bars ?? 0 }} closed bars · {{ quality.timeframes?.[tf]?.gaps?.count ?? 0 }} gap(s)</small>
          </div>
          <Badge :value="quality.timeframes?.[tf]?.status ?? null" />
        </div>
        <div class="quality-row">
          <div><b>Quote</b><small class="num">{{ money(f.quote?.bid) }} / {{ money(f.quote?.ask) }}</small></div>
          <Badge :value="quality.issues?.some((i: any) => i.code === 'INVALID_QUOTE') ? 'FAIL' : 'OK'" />
        </div>
        <ul v-if="quality.issues?.length" class="small negative" style="margin: 10px 0 0; padding-left: 16px">
          <li v-for="(i, n) in quality.issues" :key="n">{{ i.timeframe ? i.timeframe + ': ' : '' }}{{ i.message || humanize(i.code) }}</li>
        </ul>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Features</h2><span class="tag">Measurements</span></div>
      <div class="panel-body">
        <table class="feature-table">
          <thead><tr><th>Indicator</th><th v-for="tf in frames" :key="tf">{{ tf }}</th></tr></thead>
          <tbody>
            <tr v-for="[label, key, fmt] in ROWS" :key="key">
              <td>{{ label }}</td>
              <td v-for="tf in frames" :key="tf">{{ fmt(f.features?.[tf]?.[key]) }}</td>
            </tr>
          </tbody>
        </table>
        <p class="hint" style="margin-top: 10px">Features are the inputs every strategy reads. They describe the market; they are not a signal.</p>
      </div>
    </section>
  </div>
</template>
