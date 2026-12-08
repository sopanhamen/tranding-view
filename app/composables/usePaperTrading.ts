// Paper-trading engine for the live chart: a simulated XAUUSD account with
// market orders, pending orders (limit / stop) and stop-loss / take-profit,
// evaluated against every quote from the live feed. Nothing here reaches the
// broker: the MT5 API only executes v2 strategy candidates. State persists in
// localStorage so positions survive a reload.

import { computed, reactive, watch } from 'vue'
import type { Quote } from '~/utils/feed'
import { useWorkspace } from '~/composables/useWorkspace'
import { money, signed, uuid } from '~/utils/format'

export const SYMBOL = 'XAUUSD'
export const CONTRACT_SIZE = 100 // troy ounces per lot
export const LEVERAGE = 100
export const START_BALANCE = 10_000
export const MIN_LOT = 0.01
export const MAX_LOT = 50

export type Side = 'buy' | 'sell'
export type OrderKind = 'market' | 'limit' | 'stop'
export type CloseReason = 'manual' | 'sl' | 'tp'

export interface Position {
  id: string
  ticket: number
  side: Side
  lots: number
  entry: number
  sl: number | null
  tp: number | null
  openedAt: number
}

export interface PendingOrder {
  id: string
  ticket: number
  side: Side
  kind: 'limit' | 'stop'
  lots: number
  price: number
  sl: number | null
  tp: number | null
  createdAt: number
}

export interface ClosedTrade {
  id: string
  ticket: number
  side: Side
  lots: number
  entry: number
  exit: number
  openedAt: number
  closedAt: number
  pnl: number
  reason: CloseReason
}

export interface OrderInput {
  side: Side
  kind: OrderKind
  lots: number
  price: number | null
  sl: number | null
  tp: number | null
}

interface Book {
  balance: number
  seq: number
  positions: Position[]
  orders: PendingOrder[]
  history: ClosedTrade[]
}

const STORE_KEY = 'aurum.paper.v1'
const round2 = (v: number) => Math.round(v * 100) / 100

const freshBook = (): Book => ({ balance: START_BALANCE, seq: 1000, positions: [], orders: [], history: [] })

function loadBook(): Book {
  if (typeof localStorage === 'undefined') return freshBook()
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null')
    if (raw && Number.isFinite(raw.balance)) return { ...freshBook(), ...raw }
  } catch {
    /* corrupt store: start over */
  }
  return freshBook()
}

const book = reactive<Book>(loadBook())
const quote = reactive<Quote>({ bid: NaN, ask: NaN, last: NaN, time: 0 })

// The order ticket's draft, shared by the ticket and the chart's preview lines.
const ticket = reactive({
  side: 'buy' as Side,
  kind: 'market' as OrderKind,
  lots: '0.10',
  price: '',
  useSl: false,
  sl: '',
  useTp: false,
  tp: '',
  oneClick: false,
})

let persistBound = false

// ---- Pricing -----------------------------------------------------------------

const hasQuote = () => Number.isFinite(quote.bid) && Number.isFinite(quote.ask)

// Buys open at the ask and close at the bid; sells the reverse.
const openPrice = (side: Side) => (side === 'buy' ? quote.ask : quote.bid)
const closePrice = (side: Side) => (side === 'buy' ? quote.bid : quote.ask)

export function pnlAt(side: Side, lots: number, entry: number, price: number) {
  return (side === 'buy' ? price - entry : entry - price) * lots * CONTRACT_SIZE
}

export const marginFor = (lots: number, price: number) => (lots * CONTRACT_SIZE * price) / LEVERAGE

function floating(p: Position) {
  const px = closePrice(p.side)
  return Number.isFinite(px) ? pnlAt(p.side, p.lots, p.entry, px) : 0
}

const account = computed(() => {
  const float = book.positions.reduce((s, p) => s + floating(p), 0)
  const margin = book.positions.reduce((s, p) => s + marginFor(p.lots, p.entry), 0)
  const equity = book.balance + float
  return {
    balance: book.balance,
    floating: float,
    equity,
    margin,
    free: equity - margin,
    level: margin > 0 ? (equity / margin) * 100 : null,
  }
})

// ---- Validation --------------------------------------------------------------

const fmt = (v: number) => money(v)

export function normalizeLots(raw: number) {
  return Math.round(raw * 100) / 100
}

function checkLevels(side: Side, entry: number, sl: number | null, tp: number | null): string | null {
  if (sl != null) {
    if (!Number.isFinite(sl) || sl <= 0) return 'Enter a valid stop-loss price.'
    if (side === 'buy' && sl >= entry) return `Stop loss for a buy must be below ${fmt(entry)}.`
    if (side === 'sell' && sl <= entry) return `Stop loss for a sell must be above ${fmt(entry)}.`
  }
  if (tp != null) {
    if (!Number.isFinite(tp) || tp <= 0) return 'Enter a valid take-profit price.'
    if (side === 'buy' && tp <= entry) return `Take profit for a buy must be above ${fmt(entry)}.`
    if (side === 'sell' && tp >= entry) return `Take profit for a sell must be below ${fmt(entry)}.`
  }
  return null
}

function checkPending(side: Side, kind: 'limit' | 'stop', price: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Enter the order price.'
  const ask = quote.ask
  const bid = quote.bid
  if (kind === 'limit' && side === 'buy' && price >= ask)
    return `A buy limit must sit below the ask (${fmt(ask)}). Use a buy stop to enter above.`
  if (kind === 'limit' && side === 'sell' && price <= bid)
    return `A sell limit must sit above the bid (${fmt(bid)}). Use a sell stop to enter below.`
  if (kind === 'stop' && side === 'buy' && price <= ask)
    return `A buy stop must sit above the ask (${fmt(ask)}). Use a buy limit to enter below.`
  if (kind === 'stop' && side === 'sell' && price >= bid)
    return `A sell stop must sit below the bid (${fmt(bid)}). Use a sell limit to enter above.`
  return null
}

export function validateOrder(o: OrderInput): string | null {
  if (!hasQuote()) return 'Waiting for a live quote.'
  if (!Number.isFinite(o.lots) || o.lots < MIN_LOT) return `Volume must be at least ${MIN_LOT} lots.`
  if (o.lots > MAX_LOT) return `Volume cannot exceed ${MAX_LOT} lots.`
  const entry = o.kind === 'market' ? openPrice(o.side) : (o.price ?? NaN)
  if (o.kind !== 'market') {
    const pending = checkPending(o.side, o.kind, entry)
    if (pending) return pending
  }
  const levels = checkLevels(o.side, entry, o.sl, o.tp)
  if (levels) return levels
  if (marginFor(o.lots, entry) > account.value.free)
    return `Not enough free margin: this order needs ${fmt(marginFor(o.lots, entry))} USD.`
  return null
}

// ---- Actions -----------------------------------------------------------------

function notify(message: string) {
  useWorkspace().toast(message)
}

const label = (side: Side, lots: number) => `${side === 'buy' ? 'Buy' : 'Sell'} ${lots.toFixed(2)} ${SYMBOL}`

function openPosition(side: Side, lots: number, entry: number, sl: number | null, tp: number | null): Position {
  const p: Position = { id: uuid(), ticket: ++book.seq, side, lots, entry: round2(entry), sl, tp, openedAt: Date.now() }
  book.positions.unshift(p)
  return p
}

function placeOrder(o: OrderInput): string | null {
  const error = validateOrder(o)
  if (error) return error
  const lots = normalizeLots(o.lots)
  if (o.kind === 'market') {
    const p = openPosition(o.side, lots, openPrice(o.side), o.sl, o.tp)
    notify(`${label(o.side, lots)} filled at ${fmt(p.entry)} · #${p.ticket}`)
  } else {
    const order: PendingOrder = {
      id: uuid(),
      ticket: ++book.seq,
      side: o.side,
      kind: o.kind,
      lots,
      price: round2(o.price!),
      sl: o.sl,
      tp: o.tp,
      createdAt: Date.now(),
    }
    book.orders.unshift(order)
    notify(`${label(o.side, lots)} ${o.kind} placed at ${fmt(order.price)} · #${order.ticket}`)
  }
  return null
}

function closePosition(id: string, reason: CloseReason = 'manual', at?: number) {
  const i = book.positions.findIndex((p) => p.id === id)
  if (i < 0) return
  const p = book.positions[i]!
  const exit = round2(at ?? closePrice(p.side))
  if (!Number.isFinite(exit)) return notify('No live quote to close against.')
  const pnl = round2(pnlAt(p.side, p.lots, p.entry, exit))
  book.positions.splice(i, 1)
  book.balance = round2(book.balance + pnl)
  book.history.unshift({
    id: p.id,
    ticket: p.ticket,
    side: p.side,
    lots: p.lots,
    entry: p.entry,
    exit,
    openedAt: p.openedAt,
    closedAt: Date.now(),
    pnl,
    reason,
  })
  if (book.history.length > 200) book.history.length = 200
  const why = reason === 'sl' ? 'Stop loss hit' : reason === 'tp' ? 'Take profit hit' : 'Closed'
  notify(`${why}: #${p.ticket} ${label(p.side, p.lots)} at ${fmt(exit)} · ${signed(pnl)}`)
}

function closeAll() {
  for (const p of [...book.positions]) closePosition(p.id)
}

function cancelOrder(id: string) {
  const i = book.orders.findIndex((o) => o.id === id)
  if (i < 0) return
  const [o] = book.orders.splice(i, 1)
  notify(`Cancelled #${o!.ticket} ${label(o!.side, o!.lots)} ${o!.kind}`)
}

// Move a level from the chart or the tables. Null clears SL/TP.
function modify(scope: 'pos' | 'ord', id: string, field: 'sl' | 'tp' | 'price', value: number | null): string | null {
  const v = value == null ? null : round2(value)
  if (scope === 'pos') {
    const p = book.positions.find((x) => x.id === id)
    if (!p || field === 'price') return null
    const next = { sl: p.sl, tp: p.tp, [field]: v }
    // An open position's levels are judged against the price it would close at.
    const px = closePrice(p.side)
    const error = checkLevels(p.side, px, next.sl, next.tp)
    if (error) return error.replace(/must be (below|above) [\d,.]+/, (m) => m + ' (the current price)')
    p.sl = next.sl
    p.tp = next.tp
    return null
  }
  const o = book.orders.find((x) => x.id === id)
  if (!o) return null
  const next = { price: o.price, sl: o.sl, tp: o.tp, [field]: v }
  if (next.price == null) return 'A pending order needs a price.'
  const error = checkPending(o.side, o.kind, next.price) ?? checkLevels(o.side, next.price, next.sl, next.tp)
  if (error) return error
  o.price = next.price
  o.sl = next.sl
  o.tp = next.tp
  return null
}

function resetAccount() {
  Object.assign(book, freshBook())
  notify(`Paper account reset to ${fmt(START_BALANCE)} USD.`)
}

// ---- Engine --------------------------------------------------------------------

function triggered(o: PendingOrder) {
  if (o.side === 'buy') return o.kind === 'limit' ? quote.ask <= o.price : quote.ask >= o.price
  return o.kind === 'limit' ? quote.bid >= o.price : quote.bid <= o.price
}

function evaluate() {
  if (!hasQuote()) return
  for (const o of [...book.orders]) {
    if (!triggered(o)) continue
    book.orders.splice(book.orders.indexOf(o), 1)
    // Limits fill at their price (or better); stops fill at market.
    const fill = o.kind === 'limit' ? o.price : openPrice(o.side)
    if (marginFor(o.lots, fill) > account.value.free) {
      notify(`#${o.ticket} rejected on trigger: not enough free margin.`)
      continue
    }
    const p = openPosition(o.side, o.lots, fill, o.sl, o.tp)
    notify(`${label(o.side, o.lots)} ${o.kind} triggered at ${fmt(p.entry)} · #${p.ticket}`)
  }
  for (const p of [...book.positions]) {
    const px = closePrice(p.side)
    const long = p.side === 'buy'
    if (p.sl != null && (long ? px <= p.sl : px >= p.sl)) closePosition(p.id, 'sl', px)
    else if (p.tp != null && (long ? px >= p.tp : px <= p.tp)) closePosition(p.id, 'tp', p.tp)
  }
}

function onQuote(q: Quote) {
  Object.assign(quote, q)
  evaluate()
}

export function usePaperTrading() {
  if (!persistBound && typeof localStorage !== 'undefined') {
    persistBound = true
    watch(book, (b) => localStorage.setItem(STORE_KEY, JSON.stringify(b)), { deep: true })
  }
  return {
    book,
    quote,
    ticket,
    account,
    floating,
    openPrice,
    closePrice,
    onQuote,
    placeOrder,
    validateOrder,
    closePosition,
    closeAll,
    cancelOrder,
    modify,
    resetAccount,
  }
}
