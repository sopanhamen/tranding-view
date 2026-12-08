<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { loginError } from '~/utils/api'
import { accountMoney, money, timefmt, humanize } from '~/utils/format'

const { state, openModal, refreshData, disconnect } = useWorkspace()

// GET /mt5/symbols specification, in display order. Null until a fresh snapshot.
const spec = computed(() => state.spec)
const SPEC_ROWS: [string, (s: any) => string][] = [
  ['Point · digits', (s) => `${s.point ?? '—'} · ${s.digits ?? '—'}`],
  ['Contract size', (s) => (s.contract_size == null ? '—' : `${money(s.contract_size, 0)} ${s.currency_base ?? ''}`.trim())],
  ['Tick size · value', (s) => `${s.tick_size ?? '—'} · ${s.tick_value == null ? '—' : accountMoney(s.tick_value, s.currency_profit || state.account.currency)}`],
  ['Volume min · step · max', (s) => `${s.volume_min ?? '—'} · ${s.volume_step ?? '—'} · ${s.volume_max ?? '—'} lots`],
  ['Stops level', (s) => (s.stops_level == null ? '—' : `${s.stops_level} points`)],
  ['Swap long · short', (s) => `${s.swap_long ?? '—'} · ${s.swap_short ?? '—'}`],
  ['Profit · margin currency', (s) => `${s.currency_profit ?? '—'} · ${s.currency_margin ?? '—'}`],
  ['Trade mode', (s) => (s.trade_mode ? humanize(s.trade_mode) : '—')],
  ['Pending orders', (s) => (s.pending_supported == null ? '—' : s.pending_supported ? (s.expiration_specified_supported ? 'Supported · with expiry' : 'Supported') : 'Not supported')],
  ['Server UTC offset', (s) => (s.server_utc_offset_seconds == null ? '—' : `UTC${s.server_utc_offset_seconds >= 0 ? '+' : '−'}${Math.abs(s.server_utc_offset_seconds) / 3600}h${s.server_utc_offset_verified ? '' : ' (unverified)'}`)],
]

const connected = computed(() => !!state.api)
const statusBadge = computed(() => {
  if (!connected.value) return 'DISCONNECTED'
  if (state.historyOnly || !state.health?.fresh) return 'HISTORY_ONLY'
  return 'CONNECTED'
})
const terminalState = computed(() => {
  const failed = loginError(state.connectionList, state.connection?.id)
  if (failed) return `Login failed: ${failed}`
  return state.connection?.active ? 'Logged into this account' : 'Worker is logging in…'
})

function askDisconnect() {
  openModal({
    type: 'confirm',
    title: 'Disconnect this session',
    description: 'Your server and broker continue running.',
    bodyHtml:
      '<p class="muted small">Disconnecting forgets this connection in the page. The MT5 terminal stays logged in, and trade plans and positions on the server are unchanged.</p>',
    label: 'Disconnect session',
    danger: true,
    onConfirm: () => disconnect(),
  })
}
</script>

<template>
  <div>
    <PageHeading title="MT5 connection" desc="One workspace. One MT5 account per connection.">
      <FormButton :variant="connected ? 'ghost' : 'primary'" icon="plug" @click="openModal({ type: 'settings' })">
        {{ connected ? 'Manage connection' : 'Connect your API' }}
      </FormButton>
    </PageHeading>

    <div class="page-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Trading terminal</h2><Badge :value="statusBadge" /></div>
          <div class="panel-body">
            <div class="instrument">
              <div class="gold-symbol">Au</div>
              <div>
                <h2>MetaTrader 5</h2>
                <p>{{ connected ? 'Account linked through your FastAPI server' : 'No account connected yet' }}</p>
              </div>
            </div>
            <dl class="connection-details">
              <div><dt>Account login</dt><dd>{{ state.account.login ?? '—' }}</dd></div>
              <div><dt>Account mode</dt><dd>{{ state.account.mode.toUpperCase() || '—' }}</dd></div>
              <div><dt>Broker server</dt><dd>{{ state.account.server || '—' }}</dd></div>
              <div><dt>Trading symbol</dt><dd>{{ state.symbol }}</dd></div>
              <div><dt>Equity / balance</dt><dd>{{ accountMoney(state.account.equity, state.account.currency) }} / {{ Number.isFinite(state.account.balance) ? accountMoney(state.account.balance, state.account.currency) : '—' }}</dd></div>
              <div><dt>Terminal permission</dt><dd :class="state.account.trade_allowed ? '' : 'negative'">{{ state.account.trade_allowed ? 'Trading allowed' : 'Trading disabled' }}</dd></div>
              <template v-if="connected">
                <div><dt>Leverage · margin</dt><dd>{{ state.account.leverage ? '1:' + state.account.leverage : '—' }} · {{ humanize(state.account.margin_mode) || '—' }}</dd></div>
                <div><dt>Terminal login</dt><dd :class="loginError(state.connectionList, state.connection?.id) ? 'negative' : ''">{{ terminalState }}</dd></div>
                <div><dt>Connection id</dt><dd class="num small">{{ state.connection?.id || '—' }}</dd></div>
                <div><dt>Worker snapshot</dt><dd :class="state.health?.fresh ? '' : 'negative'">{{ state.health?.fresh ? `${Math.round(state.health.snapshot_age_seconds)}s old · ${timefmt(state.health.snapshot_updated_at)}` : 'Stale — worker offline' }}</dd></div>
                <div><dt>Broker backend</dt><dd>{{ state.brokerBackend || '—' }}</dd></div>
                <div><dt>API origin</dt><dd class="num small">{{ state.base }}</dd></div>
              </template>
            </dl>
            <div class="notice" :class="{ amber: !connected }">
              <Icon name="info" />
              {{ connected ? 'Your API logs its Windows worker into this account. Reconnect with other credentials to switch accounts.' : 'Connect an MT5 account to load account details and run the strategy engine.' }}
            </div>
            <div class="row" style="margin-top: 18px">
              <FormButton icon="refresh" @click="refreshData()">Check connection</FormButton>
              <FormButton v-if="connected" variant="ghost" @click="askDisconnect">Disconnect session</FormButton>
            </div>
          </div>
        </section>

        <section v-if="connected" class="panel">
          <div class="panel-head"><h2>Symbol specification</h2><span class="tag">{{ state.symbol }}</span></div>
          <div class="panel-body">
            <dl v-if="spec" class="connection-details">
              <div v-for="[label, fmt] in SPEC_ROWS" :key="label"><dt>{{ label }}</dt><dd class="num">{{ fmt(spec) }}</dd></div>
            </dl>
            <EmptyState v-else title="Specification not published yet" description="The worker reports broker contract data with its next fresh snapshot." />
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Connection architecture</h2><span class="tag">Server-managed credentials</span></div>
          <div class="connection-diagram">
            <div><Icon name="monitor" />Your workspace</div>
            <Icon name="arrow" />
            <div><Icon name="server" />FastAPI</div>
            <Icon name="arrow" />
            <div><Icon name="monitor" />Windows MT5</div>
          </div>
          <div class="panel-body" style="padding-top: 0">
            <div class="evidence-grid">
              <div class="evidence-item row"><Icon name="database" cls="gold" /><div>Neon PostgreSQL<small>Candidates, commands and trade journal</small></div></div>
            </div>
            <p class="hint" style="margin-top: 16px">Database credentials stay on the server. The MT5 password is sent once and stored encrypted there; it is never returned to this page. Android MT5 connects separately to the same broker account.</p>
          </div>
        </section>
      </div>

      <aside class="panel">
        <div class="panel-head"><h2>Before you connect</h2></div>
        <div class="panel-body">
          <ul class="info-list">
            <li><Icon name="check" /><div><strong>Start your Windows worker</strong><small>It logs the MT5 terminal into the account you connect.</small></div></li>
              <li><Icon name="check" /><div><strong>Have your MT5 login ready</strong><small>Account number, trading password and the exact server name.</small></div></li>
            <li><Icon name="check" /><div><strong>Check your API origin</strong><small>Use HTTPS for a hosted backend.</small></div></li>
            <li><Icon name="check" /><div><strong>Allow this frontend origin</strong><small>The API’s CORS allows http://localhost:3000 by default. Run this app there, or add your origin on the server.</small></div></li>
            <li><Icon name="shield" /><div><strong>Begin on a demo account</strong><small>Real trading also requires the server’s explicit setting.</small></div></li>
          </ul>
        </div>
      </aside>
    </div>

    <AppFooter />
  </div>
</template>
