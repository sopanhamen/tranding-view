<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useStrategyDesk } from '~/composables/useStrategyDesk'
import { TIMEFRAMES } from '~/utils/api'
import { money, percent, datefmt, accountMoney, humanize } from '~/utils/format'

const { state, openModal } = useWorkspace()
const { desk, loadJournal, loadStrategies } = useStrategyDesk()

const h = computed(() => desk.history)
const overall = computed(() => h.value?.performance?.overall)
const byStrategy = computed(() => Object.entries(h.value?.performance?.by_strategy ?? {}) as [string, any][])
const currency = computed(() => state.account.currency || 'USD')

const strategyOptions = computed(() => [
  { value: '', label: 'All strategies' },
  ...(desk.registry?.strategies ?? []).map((s: any) => ({ value: s.id, label: humanize(s.id) })),
])
const OUTCOMES = ['', 'WIN', 'LOSS', 'BREAKEVEN', 'UNRESOLVED'].map((o) => ({ value: o, label: o ? humanize(o) : 'All outcomes' }))
const SOURCES = ['', 'mock', 'demo', 'live'].map((s) => ({ value: s, label: s ? humanize(s) : 'Account default' }))
const TFS = [{ value: '', label: 'All timeframes' }, ...TIMEFRAMES.map((t) => ({ value: t, label: t }))]

const winRate = (p: any) => (p?.win_rate == null ? '—' : percent(p.win_rate))
const expectancy = (p: any) => (p?.expectancy_r == null ? '—' : (p.expectancy_r >= 0 ? '+' : '') + p.expectancy_r.toFixed(2) + 'R')

onMounted(() => {
  loadJournal()
  if (!desk.registry) loadStrategies()
})
watch(() => [{ ...desk.filters }, state.connection?.id], loadJournal, { deep: true })
</script>

<template>
  <div>
    <PageHeading title="Strategy journal" desc="Finished trades scored per strategy version. History, not a prediction.">
      <FormButton v-if="state.api" variant="ghost" icon="refresh" :loading="desk.historyBusy" loading-text="Loading…" @click="loadJournal">Refresh</FormButton>
    </PageHeading>

    <EmptyState v-if="!state.api" title="Connect MT5 to see the journal" description="Outcomes come from trades the server opened and reconciled.">
      <FormButton variant="primary" icon="plug" @click="openModal({ type: 'settings' })">Connect your account</FormButton>
    </EmptyState>

    <template v-else>
      <div class="desk-toolbar">
        <FormSelect id="j-strategy" v-model="desk.filters.strategy" :options="strategyOptions" label="Strategy" hide-label aria-label="Strategy" />
        <FormSelect id="j-outcome" v-model="desk.filters.outcome" :options="OUTCOMES" label="Outcome" hide-label aria-label="Outcome" />
        <FormSelect id="j-tf" v-model="desk.filters.timeframe" :options="TFS" label="Timeframe" hide-label aria-label="Timeframe" />
        <FormSelect id="j-source" v-model="desk.filters.source" :options="SOURCES" label="Source" hide-label aria-label="Result source" />
        <span class="hint">Source {{ h?.source ?? '—' }} · sources are never mixed.</span>
      </div>

      <FormError :message="desk.historyError" style="margin-bottom: 14px" />

      <div v-if="overall" class="summary-grid">
        <div class="summary-card">
          <span class="muted">Win rate</span>
          <strong>{{ winRate(overall) }}</strong>
          <small>{{ overall.sample.decided }} decided of {{ overall.sample.min_sample }} needed{{ overall.win_rate_ci95 ? ` · 95% CI ${percent(overall.win_rate_ci95.low, 0)}–${percent(overall.win_rate_ci95.high, 0)}` : '' }}</small>
        </div>
        <div class="summary-card">
          <span class="muted">Expectancy</span>
          <strong>{{ expectancy(overall) }}</strong>
          <small>{{ overall.expectancy_money == null ? 'Reported once the sample is large enough' : accountMoney(overall.expectancy_money, currency) + ' per trade' }}</small>
        </div>
        <div class="summary-card">
          <span class="muted">Realised P/L</span>
          <strong :class="(overall.total_realised_pnl ?? 0) >= 0 ? 'positive' : 'negative'">{{ overall.total_realised_pnl == null ? '—' : accountMoney(overall.total_realised_pnl, currency) }}</strong>
          <small>{{ overall.sample.trades }} recorded trade{{ overall.sample.trades === 1 ? '' : 's' }}</small>
        </div>
      </div>
      <div v-if="overall?.explanation" class="notice amber" style="margin-bottom: 18px"><Icon name="info" /> {{ overall.explanation }}</div>

      <section v-if="byStrategy.length" class="panel" style="margin-bottom: 18px">
        <div class="panel-head"><h2>By strategy version</h2><span class="tag">Current versions</span></div>
        <div class="panel-body">
          <div class="by-strategy">
            <div v-for="[id, p] in byStrategy" :key="id" class="evidence-item">
              <div class="row between"><strong>{{ humanize(id) }}</strong><span class="num subtle">v{{ p.filters?.strategy_version ?? '—' }}</span></div>
              <div class="metric-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 10px">
                <div><span>Win rate</span><strong>{{ winRate(p) }}</strong></div>
                <div><span>Expectancy</span><strong>{{ expectancy(p) }}</strong></div>
                <div><span>Decided</span><strong>{{ p.sample.decided }}/{{ p.sample.min_sample }}</strong></div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="page-grid">
        <section class="panel">
          <div class="panel-head"><h2>Finished trades</h2><span class="tag">{{ h?.trades?.length ?? 0 }} shown</span></div>
          <div v-if="h?.trades?.length" class="table-wrap">
            <table>
              <thead><tr><th>Opened (UTC+7)</th><th>Side</th><th>Lots</th><th>Entry → close</th><th>R</th><th>P/L</th><th>Outcome</th></tr></thead>
              <tbody>
                <tr v-for="t in h.trades" :key="t.id">
                  <td class="num nowrap">{{ datefmt(t.opened_at) }}<br><span class="small subtle">{{ humanize(t.strategy) }} v{{ t.strategy_version }} · {{ t.timeframe || '—' }}</span></td>
                  <td><span class="side-indicator" :class="{ sell: t.side === 'SELL' }">{{ t.side }}</span></td>
                  <td class="num">{{ money(t.volume) }}</td>
                  <td class="num nowrap">{{ money(t.entry_price) }} → {{ money(t.close_price) }}</td>
                  <td class="num" :class="t.realised_r == null ? '' : t.realised_r >= 0 ? 'positive' : 'negative'">{{ t.realised_r == null ? '—' : t.realised_r.toFixed(2) }}</td>
                  <td class="num" :class="t.realised_pnl == null ? '' : t.realised_pnl >= 0 ? 'positive' : 'negative'">{{ t.realised_pnl == null ? '—' : accountMoney(t.realised_pnl, currency) }}</td>
                  <td><Badge :value="t.outcome" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <EmptyState v-else :title="desk.historyBusy ? 'Loading trades…' : 'No finished trades'" description="A trade is listed once it closes and the worker reconciles the broker deals." />
        </section>

        <aside class="panel">
          <div class="panel-head"><h2>How outcomes are scored</h2><Icon name="info" cls="muted" /></div>
          <div class="panel-body">
            <ul v-if="overall?.definition" class="info-list">
              <li><Icon name="check" cls="positive" /><div><strong>Win</strong><small>{{ overall.definition.win }}</small></div></li>
              <li><Icon name="close" cls="negative" /><div><strong>Loss</strong><small>{{ overall.definition.loss }}</small></div></li>
              <li><Icon name="line" /><div><strong>Breakeven</strong><small>{{ overall.definition.breakeven }}</small></div></li>
              <li><Icon name="bars" /><div><strong>R multiple</strong><small>{{ overall.definition.r_multiple }}</small></div></li>
            </ul>
            <p class="hint" style="margin-top: 12px">Win rate stays empty until enough decided trades exist. It describes the past sample, not the next trade.</p>
          </div>
        </aside>
      </div>
    </template>

    <AppFooter />
  </div>
</template>
