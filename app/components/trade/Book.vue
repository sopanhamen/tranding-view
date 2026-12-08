<script setup lang="ts">
import { computed, ref } from 'vue'
import { usePaperTrading, START_BALANCE } from '~/composables/usePaperTrading'
import { useWorkspace } from '~/composables/useWorkspace'
import { money, signed, datefmt } from '~/utils/format'

// Bottom panel: open positions, pending orders and closed trades, with the
// paper account's balance, equity and margin. SL/TP/price cells are editable.

const collapsed = defineModel<boolean>('collapsed', { default: false })

const { book, account, floating, closePrice, closePosition, closeAll, cancelOrder, modify, resetAccount } = usePaperTrading()
const { toast } = useWorkspace()

type Tab = 'positions' | 'orders' | 'history'
const tab = ref<Tab>('positions')
const tabs = computed(() => [
  { id: 'positions' as Tab, label: 'Positions', count: book.positions.length },
  { id: 'orders' as Tab, label: 'Pending orders', count: book.orders.length },
  { id: 'history' as Tab, label: 'History', count: book.history.length },
])

const realized = computed(() => book.history.reduce((s, t) => s + t.pnl, 0))
const tone = (v: number) => (v > 0 ? 'positive' : v < 0 ? 'negative' : '')
const REASONS = { manual: 'Closed', sl: 'Stop loss', tp: 'Take profit' } as const

function commit(scope: 'pos' | 'ord', id: string, field: 'sl' | 'tp' | 'price', e: Event) {
  const el = e.target as HTMLInputElement
  const raw = el.value.trim()
  const value = raw === '' ? null : Number(raw)
  const error = value !== null && !Number.isFinite(value) ? 'Enter a number, or leave it empty to remove the level.' : modify(scope, id, field, value)
  if (error) {
    toast(error)
    // Put the stored value back.
    const row: { sl: number | null; tp: number | null; price?: number } | undefined = scope === 'pos' ? book.positions.find((p) => p.id === id) : book.orders.find((o) => o.id === id)
    el.value = row?.[field] != null ? Number(row[field]).toFixed(2) : ''
  }
}

const cell = (v: number | null) => (v != null ? v.toFixed(2) : '')

function onReset() {
  if (confirm(`Reset the paper account? Open positions, pending orders and history are cleared and the balance returns to ${money(START_BALANCE)} USD.`)) resetAccount()
}
</script>

<template>
  <section class="tv-book" :class="{ collapsed }">
    <div class="tv-book-bar">
      <div class="tv-tabs" role="tablist" aria-label="Trading panel">
        <button
          v-for="t in tabs"
          :key="t.id"
          type="button"
          role="tab"
          :aria-selected="tab === t.id"
          :class="{ active: tab === t.id }"
          @click="tab = t.id; collapsed = false"
        >
          {{ t.label }}<span v-if="t.count" class="tv-count">{{ t.count }}</span>
        </button>
      </div>
      <dl class="tv-account">
        <div><dt>Balance</dt><dd class="num">{{ money(account.balance) }}</dd></div>
        <div><dt>Equity</dt><dd class="num">{{ money(account.equity) }}</dd></div>
        <div><dt>Floating P/L</dt><dd class="num" :class="tone(account.floating)">{{ signed(account.floating) }}</dd></div>
        <div><dt>Margin</dt><dd class="num">{{ money(account.margin) }}</dd></div>
        <div><dt>Free margin</dt><dd class="num">{{ money(account.free) }}</dd></div>
        <div><dt>Level</dt><dd class="num">{{ account.level != null ? account.level.toFixed(0) + '%' : '—' }}</dd></div>
      </dl>
      <div class="tv-book-actions">
        <button v-if="tab === 'positions' && book.positions.length" type="button" class="tv-mini danger" @click="closeAll">Close all</button>
        <button type="button" class="tv-mini" title="Reset the paper account" @click="onReset"><Icon name="refresh" /> Reset</button>
        <FormIconButton :icon="collapsed ? 'up' : 'down'" :label="collapsed ? 'Expand panel' : 'Collapse panel'" @click="collapsed = !collapsed" />
      </div>
    </div>

    <div v-if="!collapsed" class="tv-book-body">
      <!-- Positions -->
      <template v-if="tab === 'positions'">
        <table v-if="book.positions.length" class="tv-table">
          <thead>
            <tr><th>Ticket</th><th>Opened</th><th>Side</th><th>Lots</th><th>Entry</th><th>Price</th><th>Take profit</th><th>Stop loss</th><th class="r">P/L (USD)</th><th /></tr>
          </thead>
          <tbody>
            <tr v-for="p in book.positions" :key="p.id">
              <td class="num">#{{ p.ticket }}</td>
              <td class="num nowrap">{{ datefmt(p.openedAt) }}</td>
              <td><span class="tv-sidetag" :class="p.side">{{ p.side }}</span></td>
              <td class="num">{{ p.lots.toFixed(2) }}</td>
              <td class="num">{{ money(p.entry) }}</td>
              <td class="num">{{ money(closePrice(p.side)) }}</td>
              <td><input class="tv-cell-input num" :value="cell(p.tp)" placeholder="—" aria-label="Take profit" @change="commit('pos', p.id, 'tp', $event)"></td>
              <td><input class="tv-cell-input num" :value="cell(p.sl)" placeholder="—" aria-label="Stop loss" @change="commit('pos', p.id, 'sl', $event)"></td>
              <td class="num r strong" :class="tone(floating(p))">{{ signed(floating(p)) }}</td>
              <td class="r"><button type="button" class="tv-x" :aria-label="`Close position #${p.ticket}`" title="Close at market" @click="closePosition(p.id)"><Icon name="close" /></button></td>
            </tr>
          </tbody>
        </table>
        <p v-else class="tv-empty">No open positions. Use the order ticket, or switch on one-click trading.</p>
      </template>

      <!-- Pending orders -->
      <template v-else-if="tab === 'orders'">
        <table v-if="book.orders.length" class="tv-table">
          <thead>
            <tr><th>Ticket</th><th>Placed</th><th>Type</th><th>Lots</th><th>Price</th><th>Market</th><th>Take profit</th><th>Stop loss</th><th /></tr>
          </thead>
          <tbody>
            <tr v-for="o in book.orders" :key="o.id">
              <td class="num">#{{ o.ticket }}</td>
              <td class="num nowrap">{{ datefmt(o.createdAt) }}</td>
              <td><span class="tv-sidetag" :class="o.side">{{ o.side }} {{ o.kind }}</span></td>
              <td class="num">{{ o.lots.toFixed(2) }}</td>
              <td><input class="tv-cell-input num" :value="cell(o.price)" aria-label="Order price" @change="commit('ord', o.id, 'price', $event)"></td>
              <td class="num subtle">{{ money(o.side === 'buy' ? closePrice('sell') : closePrice('buy')) }}</td>
              <td><input class="tv-cell-input num" :value="cell(o.tp)" placeholder="—" aria-label="Take profit" @change="commit('ord', o.id, 'tp', $event)"></td>
              <td><input class="tv-cell-input num" :value="cell(o.sl)" placeholder="—" aria-label="Stop loss" @change="commit('ord', o.id, 'sl', $event)"></td>
              <td class="r"><button type="button" class="tv-x" :aria-label="`Cancel order #${o.ticket}`" title="Cancel order" @click="cancelOrder(o.id)"><Icon name="close" /></button></td>
            </tr>
          </tbody>
        </table>
        <p v-else class="tv-empty">No pending orders. Pick Limit or Stop in the ticket, then click the chart to set the price.</p>
      </template>

      <!-- History -->
      <template v-else>
        <table v-if="book.history.length" class="tv-table">
          <thead>
            <tr><th>Ticket</th><th>Side</th><th>Lots</th><th>Entry</th><th>Exit</th><th>Opened</th><th>Closed</th><th>Reason</th><th class="r">P/L (USD)</th></tr>
          </thead>
          <tbody>
            <tr v-for="t in book.history" :key="t.id">
              <td class="num">#{{ t.ticket }}</td>
              <td><span class="tv-sidetag" :class="t.side">{{ t.side }}</span></td>
              <td class="num">{{ t.lots.toFixed(2) }}</td>
              <td class="num">{{ money(t.entry) }}</td>
              <td class="num">{{ money(t.exit) }}</td>
              <td class="num nowrap">{{ datefmt(t.openedAt) }}</td>
              <td class="num nowrap">{{ datefmt(t.closedAt) }}</td>
              <td>{{ REASONS[t.reason] }}</td>
              <td class="num r strong" :class="tone(t.pnl)">{{ signed(t.pnl) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr><td colspan="8" class="subtle">Realized P/L · {{ book.history.length }} trade(s)</td><td class="num r strong" :class="tone(realized)">{{ signed(realized) }}</td></tr>
          </tfoot>
        </table>
        <p v-else class="tv-empty">Closed trades will appear here.</p>
      </template>
    </div>
  </section>
</template>
