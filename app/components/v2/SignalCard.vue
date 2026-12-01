<script setup lang="ts">
import { computed } from 'vue'
import { money, percent, timefmt, humanize } from '~/utils/format'

// One strategy signal: SETUP (a candidate, never an order) or NO_SETUP with
// the rule that failed.
const props = defineProps<{ signal: any; selected?: boolean }>()

const s = computed(() => props.signal ?? {})
const setup = computed(() => s.value.status === 'SETUP')
const zone = computed(() => {
  const z = s.value.entry_zone
  if (!z) return '—'
  return z[0] === z[1] ? money(z[0]) : `${money(z[0])} – ${money(z[1])}`
})
</script>

<template>
  <article class="signal-card" :class="{ selected }">
    <header>
      <div>
        <strong>{{ humanize(s.name) }}</strong>
        <small>v{{ s.version }} · {{ s.timeframe }}</small>
      </div>
      <Badge :value="s.action" />
    </header>
    <p>{{ s.reason }}</p>
    <dl v-if="setup">
      <dt>Order</dt><dd>{{ s.side }} {{ humanize(s.order_type).toLowerCase() }}</dd>
      <dt>Entry</dt><dd>{{ zone }}</dd>
      <dt>Stop loss</dt><dd class="negative">{{ money(s.stop_loss) }}</dd>
      <dt>Target</dt><dd class="positive">{{ money(s.take_profit) }}</dd>
      <dt>Reward / risk</dt><dd>{{ Number.isFinite(s.target_r) ? s.target_r.toFixed(2) + 'R' : '—' }}</dd>
      <dt>Break-even win rate</dt><dd>{{ percent(s.break_even_win_rate_before_costs, 0) }}</dd>
      <dt>Valid until</dt><dd>{{ s.expires_at ? timefmt(s.expires_at * 1000) : '—' }}</dd>
    </dl>
    <dl v-else>
      <dt>Rule</dt><dd>{{ s.reason_code ?? '—' }}</dd>
    </dl>
  </article>
</template>
