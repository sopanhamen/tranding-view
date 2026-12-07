<script setup lang="ts">
import { computed } from 'vue'
import { REGIMES } from '~/utils/api'
import { humanize, money, datefmt } from '~/utils/format'

// Regime of the closed candles, the routing table it selects from, and the
// evidence the classifier used.
const props = defineProps<{ regime: any; routing?: Record<string, string | null> | null }>()

const r = computed(() => props.regime ?? {})
const fixed = (v: unknown, d = 1) => (Number.isFinite(Number(v)) && v !== null ? Number(v).toFixed(d) : '—')

const evidence = computed(() => {
  const e = r.value.evidence ?? {}
  return [
    ['ADX14', fixed(e.adx14)],
    ['+DI / −DI', `${fixed(e.plus_di14)} / ${fixed(e.minus_di14)}`],
    ['EMA20', money(e.ema20)],
    ['RSI14', fixed(e.rsi14)],
    ['20-bar range', e.range20_high == null ? '—' : `${money(e.range20_low)} – ${money(e.range20_high)}`],
    ['Trend', e.trend ? `${e.trend}${e.trend_strength ? ' · ' + humanize(e.trend_strength).toLowerCase() : ''}` : '—'],
    ['Momentum · volatility', `${e.momentum ? humanize(e.momentum) : '—'} · ${e.volatility ? humanize(e.volatility) : '—'}`],
    ['Structure', e.structure ? humanize(e.structure) : '—'],
    ['ATR vs median', e.atr14_median_ratio == null ? '—' : fixed(e.atr14_median_ratio, 2) + '×'],
    ['Pre-breakout ADX', fixed(e.pre_breakout_adx14)],
    ['BB width pct.', e.pre_breakout_bandwidth_percentile == null ? '—' : fixed(e.pre_breakout_bandwidth_percentile, 0)],
  ]
})

const route = (regime: string) => props.routing?.[regime] ?? (r.value.regime === regime ? r.value.strategy : undefined)
</script>

<template>
  <div>
    <div class="regime-hero">
      <div>
        <div class="regime-name">
          {{ humanize(r.regime) }}
          <span v-if="r.direction" class="direction" :class="String(r.direction).toLowerCase()">{{ r.direction }}</span>
        </div>
        <p class="regime-reason">{{ r.reason }}</p>
      </div>
      <div class="regime-meta">
        <span v-if="r.higher_timeframe">{{ r.higher_timeframe.timeframe }} trend <b class="num">{{ r.higher_timeframe.trend ?? '—' }}</b>{{ r.higher_timeframe.trend_strength ? ' · ' + humanize(r.higher_timeframe.trend_strength).toLowerCase() : '' }}</span>
        <span v-if="r.as_of" class="num">As of {{ datefmt(r.as_of) }}</span>
        <span class="subtle">Classifier v{{ r.version ?? '—' }}</span>
      </div>
    </div>

    <div class="route-strip" role="list" aria-label="Regime routing">
      <div
        v-for="g in REGIMES"
        :key="g"
        role="listitem"
        class="route-cell"
        :class="{ active: r.regime === g, wait: !route(g) }"
        :aria-current="r.regime === g ? 'true' : undefined"
      >
        <b>{{ humanize(g) }}</b>
        <small>{{ route(g) ? humanize(route(g)) : 'Wait' }}</small>
      </div>
    </div>

    <div class="metric-grid">
      <div v-for="[label, value] in evidence" :key="label"><span>{{ label }}</span><strong>{{ value }}</strong></div>
    </div>
  </div>
</template>
