<script setup lang="ts">
import { computed, watch } from 'vue'
import {
  usePaperTrading,
  pnlAt,
  marginFor,
  normalizeLots,
  SYMBOL,
  MIN_LOT,
  MAX_LOT,
  type OrderInput,
  type OrderKind,
  type Side,
} from '~/composables/usePaperTrading'
import { useWorkspace } from '~/composables/useWorkspace'
import { money, signed } from '~/utils/format'

// Order ticket: side with live bid/ask, market / limit / stop, volume, and
// optional take profit / stop loss. Pending prices can be picked on the chart.

const { ticket, quote, account, openPrice, placeOrder, validateOrder } = usePaperTrading()
const { toast } = useWorkspace()

const KINDS: { value: OrderKind; label: string }[] = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
  { value: 'stop', label: 'Stop' },
]
const LOT_CHIPS = [0.01, 0.1, 0.5, 1]
// Default distances (USD) when a field is first switched on.
const PENDING_GAP = 5
const SL_GAP = 10
const TP_GAP = 20

const num = (s: string) => (String(s).trim() === '' ? NaN : Number(s))
const live = computed(() => Number.isFinite(quote.bid) && Number.isFinite(quote.ask))
const spread = computed(() => (live.value ? quote.ask - quote.bid : NaN))
const dir = computed(() => (ticket.side === 'buy' ? 1 : -1))
const lots = computed(() => normalizeLots(num(ticket.lots)))

// Where the order would enter: the touch price for market, else the order price.
const entry = computed(() => (ticket.kind === 'market' ? openPrice(ticket.side) : num(ticket.price)))

const input = computed<OrderInput>(() => ({
  side: ticket.side,
  kind: ticket.kind,
  lots: lots.value,
  price: ticket.kind === 'market' ? null : num(ticket.price),
  sl: ticket.useSl ? num(ticket.sl) : null,
  tp: ticket.useTp ? num(ticket.tp) : null,
}))

const error = computed(() => (live.value ? validateOrder(input.value) : null))

const outcome = (level: string) => {
  const p = num(level)
  if (!Number.isFinite(p) || !Number.isFinite(entry.value) || !Number.isFinite(lots.value)) return null
  return { pnl: pnlAt(ticket.side, lots.value, entry.value, p), dist: Math.abs(p - entry.value) }
}
const risk = computed(() => (ticket.useSl ? outcome(ticket.sl) : null))
const reward = computed(() => (ticket.useTp ? outcome(ticket.tp) : null))
const rr = computed(() => (risk.value && reward.value && risk.value.pnl ? Math.abs(reward.value.pnl / risk.value.pnl) : null))
const margin = computed(() => (Number.isFinite(entry.value) && Number.isFinite(lots.value) ? marginFor(lots.value, entry.value) : NaN))

const submitLabel = computed(() => {
  const s = ticket.side === 'buy' ? 'Buy' : 'Sell'
  const v = Number.isFinite(lots.value) ? lots.value.toFixed(2) : '—'
  if (ticket.kind === 'market') return `${s} ${v} ${SYMBOL} @ MKT`
  return `${s} ${v} ${SYMBOL} @ ${money(num(ticket.price))} ${ticket.kind === 'limit' ? 'LMT' : 'STP'}`
})

const fix = (v: number) => (Math.round(v * 100) / 100).toFixed(2)

function setSide(side: Side) {
  if (side === ticket.side) return
  // Mirror SL/TP through the entry so they stay on the correct side.
  const e = entry.value
  ticket.side = side
  if (Number.isFinite(e)) {
    if (ticket.useSl && Number.isFinite(num(ticket.sl))) ticket.sl = fix(2 * e - num(ticket.sl))
    if (ticket.useTp && Number.isFinite(num(ticket.tp))) ticket.tp = fix(2 * e - num(ticket.tp))
  }
  if (ticket.kind !== 'market' && Number.isFinite(num(ticket.price))) ticket.kind = kindFor(side, num(ticket.price))
}

// Limit when the price is better than the market, stop when it is worse.
function kindFor(side: Side, price: number): 'limit' | 'stop' {
  return side === 'buy' ? (price < quote.ask ? 'limit' : 'stop') : price > quote.bid ? 'limit' : 'stop'
}

function onSideButton(side: Side) {
  if (!ticket.oneClick) return setSide(side)
  ticket.side = side
  const err = placeOrder({ ...input.value, side, kind: 'market', price: null })
  if (err) toast(err)
}

// A pending price a few dollars on the correct side of the market.
function seedPrice() {
  if (ticket.kind === 'market' || !live.value) return
  const p = num(ticket.price)
  if (Number.isFinite(p) && kindFor(ticket.side, p) === ticket.kind) return
  const base = ticket.side === 'buy' ? quote.ask : quote.bid
  const below = (ticket.kind === 'limit') === (ticket.side === 'buy')
  ticket.price = fix(base + (below ? -PENDING_GAP : PENDING_GAP))
}

watch(() => ticket.kind, seedPrice)

// Fields switched on before the first quote arrived get their defaults now.
watch(live, (ok) => {
  if (!ok) return
  seedPrice()
  if (ticket.useSl) toggle('sl', true)
  if (ticket.useTp) toggle('tp', true)
})

// When the entry jumps (new order type), re-seed a SL/TP left on the wrong side.
watch(
  () => ticket.kind,
  () => {
    const e = entry.value
    if (!Number.isFinite(e)) return
    const sl = num(ticket.sl)
    const tp = num(ticket.tp)
    if (ticket.useSl && !(dir.value * (e - sl) > 0)) ticket.sl = fix(e - dir.value * SL_GAP)
    if (ticket.useTp && !(dir.value * (tp - e) > 0)) ticket.tp = fix(e + dir.value * TP_GAP)
  },
  { flush: 'post' },
)

function toggle(field: 'sl' | 'tp', on: boolean) {
  if (field === 'sl') ticket.useSl = on
  else ticket.useTp = on
  if (!on || !Number.isFinite(entry.value)) return
  if (field === 'sl' && !Number.isFinite(num(ticket.sl))) ticket.sl = fix(entry.value - dir.value * SL_GAP)
  if (field === 'tp' && !Number.isFinite(num(ticket.tp))) ticket.tp = fix(entry.value + dir.value * TP_GAP)
}

function step(field: 'price' | 'sl' | 'tp' | 'lots', delta: number) {
  const cur = num(ticket[field])
  if (field === 'lots') {
    const base = Number.isFinite(cur) ? cur : 0
    ticket.lots = Math.min(MAX_LOT, Math.max(MIN_LOT, normalizeLots(base + delta))).toFixed(2)
    return
  }
  const base = Number.isFinite(cur) ? cur : entry.value
  if (Number.isFinite(base)) ticket[field] = fix(base + delta)
}

function submit() {
  const err = placeOrder(input.value)
  if (err) toast(err)
}
</script>

<template>
  <section class="tv-ticket" aria-label="Order ticket">
    <header class="tv-ticket-head">
      <div>
        <b>{{ SYMBOL }}</b>
        <small class="muted">Gold spot / U.S. dollar</small>
      </div>
      <span class="tag">Paper</span>
    </header>

    <div class="tv-sides">
      <button type="button" class="tv-side sell" :class="{ selected: ticket.side === 'sell' }" :aria-pressed="ticket.side === 'sell'" @click="onSideButton('sell')">
        <small>Sell</small>
        <b class="num">{{ money(quote.bid) }}</b>
      </button>
      <span class="tv-spread num" title="Spread">{{ Number.isFinite(spread) ? spread.toFixed(2) : '—' }}</span>
      <button type="button" class="tv-side buy" :class="{ selected: ticket.side === 'buy' }" :aria-pressed="ticket.side === 'buy'" @click="onSideButton('buy')">
        <small>Buy</small>
        <b class="num">{{ money(quote.ask) }}</b>
      </button>
    </div>

    <label class="tv-check one-click">
      <input v-model="ticket.oneClick" type="checkbox">
      <span>One-click trading <small class="subtle">— Buy/Sell executes at market</small></span>
    </label>

    <FormSegmented v-model="ticket.kind" :options="KINDS" aria-label="Order type" class="tv-kinds" />

    <div v-if="ticket.kind !== 'market'" class="tv-field">
      <label for="tv-price">{{ ticket.kind === 'limit' ? 'Limit price' : 'Stop price' }}</label>
      <div class="tv-stepper">
        <button type="button" aria-label="Lower price" @click="step('price', -0.1)">−</button>
        <input id="tv-price" v-model="ticket.price" inputmode="decimal" class="num" autocomplete="off">
        <button type="button" aria-label="Raise price" @click="step('price', 0.1)">+</button>
      </div>
      <small class="subtle">Click the chart or drag the entry line to set it. {{ ticket.side === 'buy' ? 'Below the ask = limit, above = stop.' : 'Above the bid = limit, below = stop.' }}</small>
    </div>

    <div class="tv-field">
      <label for="tv-lots">Volume <span class="subtle">(lots · 1 lot = 100 oz)</span></label>
      <div class="tv-stepper">
        <button type="button" aria-label="Decrease volume" @click="step('lots', -0.01)">−</button>
        <input id="tv-lots" v-model="ticket.lots" inputmode="decimal" class="num" autocomplete="off">
        <button type="button" aria-label="Increase volume" @click="step('lots', 0.01)">+</button>
      </div>
      <div class="tv-chips">
        <button v-for="c in LOT_CHIPS" :key="c" type="button" :class="{ selected: lots === c }" @click="ticket.lots = c.toFixed(2)">{{ c.toFixed(2) }}</button>
      </div>
    </div>

    <div class="tv-field tv-level" :class="{ off: !ticket.useTp }">
      <label class="tv-check">
        <input type="checkbox" :checked="ticket.useTp" @change="toggle('tp', ($event.target as HTMLInputElement).checked)">
        <span>Take profit</span>
        <small v-if="reward" class="positive num">{{ signed(reward.pnl) }} · {{ reward.dist.toFixed(2) }}</small>
      </label>
      <div v-if="ticket.useTp" class="tv-stepper">
        <button type="button" aria-label="Lower take profit" @click="step('tp', -0.1)">−</button>
        <input v-model="ticket.tp" inputmode="decimal" class="num" aria-label="Take-profit price" autocomplete="off">
        <button type="button" aria-label="Raise take profit" @click="step('tp', 0.1)">+</button>
      </div>
    </div>

    <div class="tv-field tv-level" :class="{ off: !ticket.useSl }">
      <label class="tv-check">
        <input type="checkbox" :checked="ticket.useSl" @change="toggle('sl', ($event.target as HTMLInputElement).checked)">
        <span>Stop loss</span>
        <small v-if="risk" class="negative num">{{ signed(risk.pnl) }} · {{ risk.dist.toFixed(2) }}</small>
      </label>
      <div v-if="ticket.useSl" class="tv-stepper">
        <button type="button" aria-label="Lower stop loss" @click="step('sl', -0.1)">−</button>
        <input v-model="ticket.sl" inputmode="decimal" class="num" aria-label="Stop-loss price" autocomplete="off">
        <button type="button" aria-label="Raise stop loss" @click="step('sl', 0.1)">+</button>
      </div>
    </div>

    <dl class="tv-summary">
      <div><dt>Entry</dt><dd class="num">{{ money(entry) }}</dd></div>
      <div><dt>Margin (1:100)</dt><dd class="num">{{ money(margin) }}</dd></div>
      <div><dt>Free margin</dt><dd class="num">{{ money(account.free) }}</dd></div>
      <div><dt>Reward / risk</dt><dd class="num">{{ rr ? rr.toFixed(2) + ' R' : '—' }}</dd></div>
    </dl>

    <p v-if="!live" class="tv-note">Waiting for the live quote…</p>
    <p v-else-if="error" class="tv-note red" role="alert">{{ error }}</p>

    <button type="button" class="tv-submit" :class="ticket.side" :disabled="!live || !!error" @click="submit">
      {{ submitLabel }}
    </button>
    <p class="tv-disclaimer">Paper trading on a live gold price. Orders are simulated in this browser and are never sent to MT5.</p>
  </section>
</template>
