<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useStrategyDesk } from '~/composables/useStrategyDesk'
import { TIMEFRAMES, REGIMES } from '~/utils/api'
import { humanize } from '~/utils/format'

const { state, openModal } = useWorkspace()
const { desk, probeBusy, loadStrategies, probe, setDeskTimeframe } = useStrategyDesk()

const list = computed<any[]>(() => desk.registry?.strategies ?? [])

onMounted(() => {
  if (!desk.registry) loadStrategies()
})
</script>

<template>
  <div>
    <PageHeading title="Strategies" desc="The registered deterministic strategies, their frozen parameters and the regime each trades.">
      <FormButton v-if="state.api" variant="ghost" icon="refresh" @click="loadStrategies">Reload</FormButton>
    </PageHeading>

    <EmptyState v-if="!state.api" title="Connect MT5 to load the strategy registry" description="The registry and its routing come from the v2 API.">
      <FormButton variant="primary" icon="plug" @click="openModal({ type: 'settings' })">Connect your account</FormButton>
    </EmptyState>

    <template v-else>
      <div class="desk-toolbar">
        <div class="timeframes" role="group" aria-label="Timeframe to run strategies on">
          <button v-for="tf in TIMEFRAMES" :key="tf" type="button" :class="{ selected: desk.tf === tf }" :aria-pressed="desk.tf === tf" @click="setDeskTimeframe(tf)">{{ tf }}</button>
        </div>
        <span class="hint">Running a strategy here is informational: nothing is stored or executable. Use the Decision desk to create a candidate.</span>
      </div>

      <div class="page-grid">
        <div class="strategy-list">
          <section v-for="s in list" :key="s.id" class="panel strategy-card">
            <div class="panel-head">
              <div>
                <h2>{{ humanize(s.id) }}</h2>
                <small>{{ s.id }} · v{{ s.version }}</small>
              </div>
              <span class="row" style="gap: 6px">
                <Badge :value="s.regime" />
                <span class="tag">{{ s.entry_method === 'MARKET' ? 'Market entry' : 'Limit entry' }}</span>
              </span>
            </div>
            <div class="panel-body">
              <p>{{ s.description }}</p>
              <div class="param-grid">
                <div v-for="(v, k) in s.parameters" :key="k">{{ String(k).replaceAll('_', ' ').toLowerCase() }}<strong>{{ v }}</strong></div>
              </div>
              <div class="row" style="margin-top: 16px; gap: 10px">
                <FormButton variant="ghost" icon="play" :loading="probeBusy.has(s.id)" loading-text="Running…" :disabled="state.historyOnly" @click="probe(s.id)">Run on {{ desk.tf }}</FormButton>
                <span v-if="desk.probes[s.id]" class="small muted">
                  Regime {{ humanize(desk.probes[s.id].regime) }} ·
                  <b :class="desk.probes[s.id].regime_fit ? 'positive' : 'negative'">{{ desk.probes[s.id].regime_fit ? 'fits' : 'does not fit' }}</b>
                </span>
              </div>
              <FormError :message="desk.probeErrors[s.id]" style="margin-top: 10px" />
              <div v-if="desk.probes[s.id]" class="probe-result">
                <V2SignalCard :signal="desk.probes[s.id].signal" :selected="desk.probes[s.id].regime_fit" />
              </div>
            </div>
          </section>
          <EmptyState v-if="!list.length" title="No strategies loaded" description="Reload the registry once the API is reachable." />
        </div>

        <aside class="panel">
          <div class="panel-head"><h2>Regime routing</h2><span class="tag">Regime v{{ desk.registry?.regime_version ?? '—' }}</span></div>
          <div class="panel-body">
            <div class="routing-table">
              <div v-for="g in REGIMES" :key="g">
                <Badge :value="g" />
                <b>{{ desk.registry?.routing?.[g] ?? 'wait' }}</b>
              </div>
            </div>
            <p class="hint" style="margin-top: 12px">High volatility and unclear regimes route to no strategy, so the engine waits. Trades are scored under the strategy's own id and version; any rule change ships as a new version.</p>
          </div>
        </aside>
      </div>
    </template>

    <AppFooter />
  </div>
</template>
