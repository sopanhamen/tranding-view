// Formatting + presentation helpers ported from the original controller.
// These stay framework-agnostic; the store supplies the account currency.

export function esc(x: unknown): string {
  return String(x ?? '').replace(
    /[&<>"']/g,
    (m) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        m
      ] as string,
  )
}

// null, undefined and '' are "no value", not zero (Number(null) === 0).
const numeric = (v: unknown): boolean =>
  v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))

export const money = (v: unknown, d = 2): string =>
  numeric(v)
    ? Number(v).toLocaleString('en-US', {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })
    : '—'

// MT5 reports an unset stop loss / take profit as 0.
export const level = (v: unknown, d = 2): string =>
  numeric(v) && Number(v) !== 0 ? money(v, d) : 'Not set'

export const signed = (v: number): string =>
  (v >= 0 ? '+' : '−') + '$' + money(Math.abs(v))

export function accountMoney(v: number, currency = 'USD'): string {
  if (!Number.isFinite(v)) return '—'
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
    }).format(v)
  } catch {
    return money(v) + ' ' + currency
  }
}

export const timefmt = (v: string | number | Date): string =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  }).format(new Date(v))

export const datefmt = (v: string | number | Date): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  }).format(new Date(v))

export const stamp = (): string => new Date().toISOString()

export const short = (id: unknown): string =>
  String(id).length > 18
    ? String(id).slice(0, 8) + '…' + String(id).slice(-4)
    : String(id)

export const uuid = (): string =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')

// datetime-local value in device-local time, ported from localDate().
export function localDate(value: string | number | Date): string {
  const d = new Date(value)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
}

// Tone used by the <Badge> component, ported from the original badge().
export function badgeTone(value: string): 'green' | 'red' | 'amber' {
  if (
    [
      'FILLED',
      'PARTIALLY_FILLED',
      'PLACED',
      'CLOSED',
      'UPDATED',
      'READY',
      'BUY',
      'BULLISH',
      'WIN',
      'CONNECTED',
      'PARTIALLY_CLOSED',
      'OK',
      'PASS',
      'APPROVED',
      'SETUP',
      'TRADE_CANDIDATE',
      'BUY_CANDIDATE',
      'MANAGED',
    ].includes(value)
  )
    return 'green'
  if (
    [
      'UNKNOWN',
      'REJECTED',
      'INVALIDATED',
      'BLOCKED',
      'SELL',
      'BEARISH',
      'LOSS',
      'UNRESOLVED',
      'NO_TRADE',
      'UNAUTHORIZED',
      'FAIL',
      'SELL_CANDIDATE',
      'HIGH_VOLATILITY',
      'NOT_APPROVED',
    ].includes(value)
  )
    return 'red'
  return 'amber'
}

// Compact "in 12m" / "3m ago" relative to now.
export function relative(v: string | number | Date, now = Date.now()): string {
  const ms = new Date(v).getTime() - now
  if (!Number.isFinite(ms)) return '—'
  const abs = Math.abs(ms)
  let text: string
  if (abs < 60000) {
    text = `${Math.round(abs / 1000)}s`
  } else if (abs < 3600000) {
    text = `${Math.round(abs / 60000)}m`
  } else {
    text = `${(abs / 3600000).toFixed(1)}h`
  }
  return ms >= 0 ? `in ${text}` : `${text} ago`
}

export const percent = (v: unknown, d = 1): string =>
  numeric(v) ? (Number(v) * 100).toFixed(d) + '%' : '—'

export const humanize = (v: unknown): string => {
  let raw = ''
  if (v != null) {
    if (typeof v === 'object') {
      try {
        raw = JSON.stringify(v) ?? ''
      } catch {
        raw = '[unserializable]'
      }
    } else {
      // JSON.stringify would wrap strings in quotes
      raw = String(v)
    }
  }
  const s = raw.replaceAll('_', ' ').toLowerCase()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''
}

export function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms))
