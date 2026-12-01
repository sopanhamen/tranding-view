<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useStrategyDesk } from '~/composables/useStrategyDesk'
import { TIMEFRAMES } from '~/utils/api'
import { humanize, datefmt } from '~/utils/format'

const { state, openModal } = useWorkspace()
const { desk, loadMarket, loadStrategies, setDeskTimeframe, runConsensus } = useStrategyDesk()

const HORIZONS = [1, 2, 4, 8, 24].map((h) => ({ value: h * 60, label: `${h}h horizon` }))

const c = computed(() => desk.consensus)
const routing = computed(() => desk.registry?.routing ?? null)
// Signals carry the timeframe the consensus ran on.
const fresh = computed(() => (c.value?.signals?.[0]?.timeframe ?? desk.tf) === desk.tf)

// The regime only changes on a closed bar; refresh it on a slow cadence.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  loadMarket()
  if (!desk.registry) loadStrategies()
  timer = setInterval(() => !document.hidden && loadMarket(), 30_000)
})
onUnmounted(() => clearInterval(timer))
watch(() => state.connection?.id, () => {
  loadMarket()
  loadStrategies()
})
</script>

<template>
  <div>
    <PageHeading title="Decision desk" desc="Deterministic, regime-routed signals. Nothing is sent until you approve it.">
      <FormButton v-if="state.api" variant="ghost" icon="refresh" :loading="desk.marketBusy" loading-text="Loading…" @click="loadMarket">Refresh regime</FormButton>
    </PageHeading>

    <EmptyState v-if="!state.api" title="Connect MT5 to use the strategy engine" description="The v2 pipeline reads the worker's closed candles for your connection.">
      <FormButton variant="primary" icon="plug" @click="openModal({ type: 'settings' })">Connect your account</FormButton>
    </EmptyState>

    <template v-else>
      <div class="desk-toolbar">
        <div class="timeframes" role="group" aria-label="Timeframe">
          <button v-for="tf in TIMEFRAMES" :key="tf" type="button" :class="{ selected: desk.tf === tf }" :aria-pressed="desk.tf === tf" @click="setDeskTimeframe(tf)">{{ tf }}</button>
        </div>
        <FormSelect id="v2-horizon" v-model="desk.horizon" :options="HORIZONS" label="Horizon" hide-label aria-label="Horizon" />
        <span class="spacer" />
        <FormButton variant="primary" icon="spark" :loading="desk.consensusBusy" loading-text="Validating…" :disabled="state.historyOnly" @click="runConsensus">Run consensus</FormButton>
      </div>

      <div v-if="desk.marketError" class="status-banner red">
        <Icon name="info" />
        <div><strong>Market data unavailable</strong><p>{{ desk.marketError }}</p></div>
        <FormButton variant="ghost" @click="loadMarket">Retry</FormButton>
      </div>

      <div class="page-grid">
        <div class="stack">
          <section class="panel" aria-labelledby="regime-title">
            <div class="panel-head">
              <h2 id="regime-title">Market regime · {{ desk.tf }}</h2>
              <span v-if="desk.regime?.strategy" class="tag">Routes to {{ humanize(desk.regime.strategy) }}</span>
              <span v-else-if="desk.regime" class="tag">Routes to wait</span>
            </div>
            <div class="panel-body">
              <V2RegimePanel v-if="desk.regime" :regime="desk.regime" :routing="routing" />
              <p v-else class="hint" style="margin: 0">{{ desk.marketBusy ? 'Classifying closed candles…' : 'No regime yet.' }}</p>
            </div>
          </section>

          <section class="panel" aria-labelledby="consensus-title">
            <div class="panel-head">
              <h2 id="consensus-title">Signal validation</h2>
              <div v-if="c" class="decision-line">
                <Badge :value="c.decision" />
                <span v-if="c.selected_strategy" class="small muted">via {{ humanize(c.selected_strategy) }}</span>
              </div>
            </div>
            <div class="panel-body">
              <FormError :message="desk.consensusError" style="margin: 0 0 12px" />
              <template v-if="c">
                <div v-if="!fresh" class="notice amber" style="margin-bottom: 14px"><Icon name="info" /> This result was run on another timeframe. Run consensus again for {{ desk.tf }}.</div>
                <V2ConsensusPipeline :checks="c.checks" />
                <p class="hint" style="margin: 16px 0 0">
                  Stored {{ c.analysis?.created_at ? datefmt(c.analysis.created_at) : '' }} as analysis <span class="num">{{ c.candidate_id?.slice(0, 8) }}</span>.
                  {{ c.decision === 'WAIT' ? 'Run consensus again after the next closed bar.' : c.executable ? 'Review the candidate below.' : 'The candidate is blocked from execution.' }}
                </p>
              </template>
              <div v-else class="empty" style="padding: 22px 10px">
                <Icon name="crosshair" />
                <h3>Run consensus to validate a signal</h3>
                <p>Checks data quality, the regime and the routed strategy against every other strategy. The result is stored as a trade candidate or a wait.</p>
              </div>
            </div>
          </section>

          <V2CandidateReview v-if="c?.decision === 'TRADE_CANDIDATE'" />

          <section v-if="c?.signals?.length" class="panel">
            <div class="panel-head"><h2>Every strategy's signal</h2><span class="tag">{{ c.signals.length }} strategies</span></div>
            <div class="panel-body">
              <div class="signal-grid">
                <V2SignalCard v-for="s in c.signals" :key="s.name" :signal="s" :selected="s.name === c.selected_strategy" />
              </div>
            </div>
          </section>
        </div>

        <aside>
          <V2MarketRail v-if="desk.features" :features="desk.features" />
          <section v-else class="panel"><div class="panel-body hint">{{ desk.marketBusy ? 'Loading data quality…' : 'Data quality and features appear once the worker snapshot is fresh.' }}</div></section>
          <div class="help-box" style="margin-top: 18px"><Icon name="shield" /><span>No AI in v2. A candidate is not an order: the risk engine, the broker preview and your approval come first.</span></div>
        </aside>
      </div>
    </template>

    <AppFooter />
  </div>
</template>
