<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useStrategyDesk } from '~/composables/useStrategyDesk'
import { money, accountMoney, datefmt, humanize, short, level } from '~/utils/format'

const { state, openModal } = useWorkspace()
const { desk, loadMonitor, askCancelCommand, askCancelPending } = useStrategyDesk()

const m = computed(() => desk.monitor)
const currency = computed(() => state.account.currency || 'USD')
const floating = computed(() =>
  (m.value?.open_trades ?? []).reduce((s: number, t: any) => s + (Number.isFinite(t.live?.floating_pnl) ? t.live.floating_pnl : 0), 0),
)
// Marker position on a −1R … +2R track.
const rLeft = (r: number) => `${Math.max(0, Math.min(100, ((r + 1) / 3) * 100))}%`

// Live snapshot: refresh every 5s while visible.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  loadMonitor()
  timer = setInterval(() => !document.hidden && loadMonitor(), 5000)
})
onUnmounted(() => clearInterval(timer))
watch(() => state.connection?.id, loadMonitor)
</script>

<template>
  <div>
    <PageHeading title="Trade monitor" desc="Open trades with live R, managed pending orders and every command still in flight.">
      <FormButton v-if="state.api" variant="ghost" icon="refresh" :loading="desk.monitorBusy && !m" loading-text="Loading…" @click="loadMonitor">Refresh</FormButton>
    </PageHeading>

    <EmptyState v-if="!state.api" title="Connect MT5 to monitor trades" description="The monitor reads the worker snapshot for your connection.">
      <FormButton variant="primary" icon="plug" @click="openModal({ type: 'settings' })">Connect your account</FormButton>
    </EmptyState>

    <template v-else>
      <div v-if="desk.monitorError" class="status-banner red">
        <Icon name="info" />
        <div><strong>Monitor unavailable</strong><p>{{ desk.monitorError }}</p></div>
        <FormButton variant="ghost" @click="loadMonitor">Retry</FormButton>
      </div>
      <div v-if="m?.exposure_blocked" class="status-banner red">
        <Icon name="lock" />
        <div><strong>New entries are blocked</strong><p>A submission has an unresolved broker outcome. Reconcile it before another entry. Closes and cancellations still work.</p></div>
        <NuxtLink class="button ghost" to="/activity">Inspect activity</NuxtLink>
      </div>

      <div class="summary-grid four">
        <div class="summary-card">
          <span class="muted">Open trades</span>
          <strong>{{ m?.open_trades?.length ?? '—' }}</strong>
          <small :class="floating >= 0 ? 'positive' : 'negative'">{{ m ? accountMoney(floating, currency) + ' floating' : 'Waiting for the snapshot' }}</small>
        </div>
        <div class="summary-card">
          <span class="muted">Pending orders</span>
          <strong>{{ m?.pending_orders?.length ?? '—' }}</strong>
          <small>{{ (m?.pending_orders ?? []).filter((o: any) => o.managed).length }} placed by this app</small>
        </div>
        <div class="summary-card">
          <span class="muted">In-flight commands</span>
          <strong>{{ m?.in_flight_commands?.length ?? '—' }}</strong>
          <small>Queued, submitting, placed or unknown</small>
        </div>
        <div class="summary-card">
          <span class="muted">Quote</span>
          <strong style="font-size: 19px">{{ money(m?.quote?.bid) }}</strong>
          <small class="num">ask {{ money(m?.quote?.ask) }}{{ m?.as_of ? ' · ' + datefmt(m.as_of) : '' }}</small>
        </div>
      </div>

      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Open trades</h2><span class="tag">Recorded by the app</span></div>
          <div v-if="m?.open_trades?.length" class="table-wrap">
            <table>
              <thead><tr><th>Opened (UTC+7)</th><th>Side</th><th>Lots</th><th>Entry → now</th><th>To stop / target</th><th>R now</th><th>Floating P/L</th></tr></thead>
              <tbody>
                <tr v-for="t in m.open_trades" :key="t.id">
                  <td class="num nowrap">{{ datefmt(t.opened_at) }}<br><span class="small subtle">{{ humanize(t.strategy) }} v{{ t.strategy_version }} · {{ t.timeframe || '—' }}</span></td>
                  <td><span class="side-indicator" :class="{ sell: t.side === 'SELL' }">{{ t.side }}</span></td>
                  <td class="num">{{ money(t.volume) }}</td>
                  <td class="num nowrap">{{ money(t.entry_price) }} → {{ t.live ? money(t.live.current_price) : '—' }}</td>
                  <td class="num nowrap"><span class="negative">{{ money(t.live?.distance_to_stop) }}</span> / <span class="positive">{{ money(t.live?.distance_to_target) }}</span></td>
                  <td>
                    <span v-if="t.live?.current_r != null" class="r-track num">
                      <i aria-hidden="true"><b :style="{ left: rLeft(t.live.current_r) }" /></i>
                      <span :class="t.live.current_r >= 0 ? 'positive' : 'negative'">{{ (t.live.current_r >= 0 ? '+' : '') + t.live.current_r.toFixed(2) }}R</span>
                    </span>
                    <span v-else class="muted small">{{ t.live ? '—' : 'Not in snapshot' }}</span>
                  </td>
                  <td class="num" :class="(t.live?.floating_pnl ?? 0) >= 0 ? 'positive' : 'negative'">{{ t.live ? accountMoney(t.live.floating_pnl, currency) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <EmptyState v-else :title="m ? 'No open trades' : 'Loading…'" description="A trade appears here once an approved order fills at the broker." />
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Pending orders</h2><span class="tag">Broker snapshot</span></div>
          <div v-if="m?.pending_orders?.length" class="table-wrap">
            <table>
              <thead><tr><th>Order</th><th>Lots</th><th>Price</th><th>SL / TP</th><th>Expires</th><th /></tr></thead>
              <tbody>
                <tr v-for="o in m.pending_orders" :key="o.ticket">
                  <td>
                    <span class="row" style="gap: 6px"><strong>{{ humanize(o.order_type) }}</strong><span v-if="!o.managed" class="tag" title="Placed outside this app; read-only here">External</span></span>
                    <span class="num small subtle">{{ o.ticket }}</span>
                  </td>
                  <td class="num">{{ money(o.volume) }}</td>
                  <td class="num">{{ money(o.price) }}</td>
                  <td class="num">{{ level(o.sl) }} / {{ level(o.tp) }}</td>
                  <td class="num">{{ o.expiration ? datefmt(o.expiration) : 'GTC' }}</td>
                  <td class="table-actions">
                    <FormButton variant="ghost" :disabled="!o.managed" :title="o.managed ? undefined : 'Only app-placed orders can be cancelled'" @click="askCancelPending(o)">Cancel order</FormButton>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <EmptyState v-else :title="m ? 'No pending orders' : 'Loading…'" description="Limit candidates rest here until they fill or expire." />
        </section>

        <section class="panel">
          <div class="panel-head"><h2>In-flight commands</h2><span class="tag">Not final yet</span></div>
          <div v-if="m?.in_flight_commands?.length" class="table-wrap">
            <table>
              <thead><tr><th>Created</th><th>Operation</th><th>State</th><th /></tr></thead>
              <tbody>
                <tr v-for="cmd in m.in_flight_commands" :key="cmd.id">
                  <td class="num nowrap">{{ cmd.created_at ? datefmt(cmd.created_at) : '—' }}</td>
                  <td>{{ humanize(cmd.kind) }}<br><span class="num small subtle">{{ short(cmd.id) }}</span></td>
                  <td><Badge :value="cmd.state" /><span v-if="cmd.state !== 'UNKNOWN'" class="spinner" style="margin-left: 6px" aria-label="In progress" /></td>
                  <td class="table-actions">
                    <FormButton v-if="cmd.state === 'QUEUED'" variant="ghost" @click="askCancelCommand(cmd)">Cancel</FormButton>
                    <NuxtLink v-else-if="cmd.state === 'UNKNOWN'" class="button ghost" to="/activity">Reconcile</NuxtLink>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <EmptyState v-else :title="m ? 'Nothing in flight' : 'Loading…'" description="Approved orders and cancellations show here until the worker reports a final state." />
        </section>

        <section v-if="m?.untracked_positions?.length" class="panel">
          <div class="panel-head"><h2>Untracked positions</h2><span class="tag">No recorded trade</span></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Ticket</th><th>Side</th><th>Lots</th><th>Entry</th><th>SL / TP</th><th>P/L</th></tr></thead>
              <tbody>
                <tr v-for="p in m.untracked_positions" :key="p.ticket">
                  <td class="num">{{ p.ticket }} <span v-if="!p.managed" class="tag">External</span></td>
                  <td><span class="side-indicator" :class="{ sell: p.side === 'SELL' }">{{ p.side }}</span></td>
                  <td class="num">{{ money(p.volume) }}</td>
                  <td class="num">{{ money(p.price_open) }}</td>
                  <td class="num">{{ level(p.sl) }} / {{ level(p.tp) }}</td>
                  <td class="num" :class="(p.profit ?? 0) >= 0 ? 'positive' : 'negative'">{{ accountMoney(p.profit, currency) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="panel-body hint">Opened manually or before the app recorded it. Manage these from Positions.</div>
        </section>
      </div>
    </template>

    <AppFooter />
  </div>
</template>
