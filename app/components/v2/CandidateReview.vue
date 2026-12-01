<script setup lang="ts">
import { computed, watch } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useStrategyDesk } from '~/composables/useStrategyDesk'
import { reasonText, isFinal, type SizingType } from '~/utils/api'
import { money, humanize, timefmt, datefmt, relative, accountMoney, short } from '~/utils/format'

// Trade candidate → risk engine → exact broker request → owner approval.
// Side, order type and price come from the candidate; only sizing, target and
// slippage limits are chosen here.
const { state } = useWorkspace()
const { desk, candidate, candidateBlocker, checkCandidate, askExecute, resetReview } = useStrategyDesk()

const SIZING_TYPES: { value: SizingType; label: string }[] = [
  { value: 'FIXED_LOTS', label: 'Fixed lots' },
  { value: 'RISK_PERCENT', label: '% of equity' },
  { value: 'RISK_AMOUNT', label: 'Risk amount' },
]
const SIZING_DEFAULTS: Record<SizingType, string> = { FIXED_LOTS: '0.01', RISK_PERCENT: '0.5', RISK_AMOUNT: '50' }

const c = computed(() => candidate())
const a = computed(() => c.value?.analysis?.data ?? {})
const expires = computed(() => Date.parse(c.value?.analysis?.expires_at))
const blocker = computed(() => (c.value ? candidateBlocker() : null))
const targets = computed<number[]>(() => a.value.take_profits ?? [])
const risk = computed(() => desk.risk?.risk ?? desk.preview?.order?.risk ?? null)
const rr = computed(() => risk.value?.net_reward_risk ?? risk.value?.gross_reward_risk ?? null)
const floor = computed(() => desk.risk?.min_reward_risk ?? 1)
const send = computed(() => desk.preview?.would_send ?? null)
const cmd = computed(() => desk.command)

// Any edit invalidates an earlier risk check.
watch(() => ({ ...desk.order }), resetReview, { deep: true })

function setSizing(type: SizingType) {
  desk.order.sizingType = type
  desk.order.sizingValue = SIZING_DEFAULTS[type]
}

const sizingLabel = computed(() =>
  desk.order.sizingType === 'FIXED_LOTS'
    ? 'Lot size'
    : desk.order.sizingType === 'RISK_PERCENT'
      ? 'Risk (% of equity)'
      : `Risk (${state.account.currency || 'USD'})`,
)

type Step = 'done' | 'current' | 'failed' | ''
const steps = computed<[string, Step][]>(() => {
  const approved = desk.risk?.approved
  const queued = !!cmd.value
  return [
    ['Candidate', 'done'],
    ['Risk engine', desk.risk ? (approved ? 'done' : 'failed') : 'current'],
    ['Broker request', desk.preview ? (desk.preview.valid ? 'done' : 'failed') : approved ? 'current' : ''],
    ['Owner approval', queued ? 'done' : desk.preview?.valid ? 'current' : ''],
    ['Broker outcome', !queued ? '' : !isFinal(cmd.value) ? 'current' : cmd.value.state === 'REJECTED' || cmd.value.state === 'UNKNOWN' ? 'failed' : 'done'],
  ]
})

const rrWidth = computed(() => `${Math.min(100, ((rr.value ?? 0) / 3) * 100)}%`)
const floorLeft = computed(() => `${Math.min(100, (floor.value / 3) * 100)}%`)
</script>

<template>
  <section v-if="c" class="panel" aria-labelledby="candidate-title">
    <div class="panel-head">
      <div>
        <h2 id="candidate-title">Trade candidate</h2>
        <span class="num small subtle">{{ short(c.candidate_id) }}</span>
      </div>
      <span class="row" style="gap: 8px">
        <span class="side-indicator" :class="{ sell: a.proposed_side === 'SELL' }">{{ a.proposed_side }}</span>
        <Badge :value="c.executable ? 'READY' : 'BLOCKED'" />
      </span>
    </div>

    <div class="panel-body">
      <div class="review-steps" aria-label="Approval steps">
        <span v-for="[label, s] in steps" :key="label" :class="s">{{ label }}</span>
      </div>

      <div class="modal-summary">
        <div><span>Order type</span><strong>{{ humanize(a.proposed_order_type || 'MARKET') }}</strong></div>
        <div><span>Entry zone</span><strong>{{ a.entry_zone?.map((v: number) => money(v)).join(' – ') || '—' }}</strong></div>
        <div><span>Stop loss</span><strong class="negative">{{ money(a.stop_loss) }}</strong></div>
        <div><span>Valid until</span><strong>{{ Number.isFinite(expires) ? `${timefmt(expires)} · ${relative(expires, state.now)}` : '—' }}</strong></div>
      </div>

      <div v-if="blocker && !cmd" class="notice red" style="margin-bottom: 18px"><Icon name="lock" /> {{ blocker }}</div>

      <template v-if="!cmd">
        <form novalidate @submit.prevent="checkCandidate">
          <FormField label="Position sizing" style="margin-bottom: 15px">
            <FormSegmented :model-value="desk.order.sizingType" :options="SIZING_TYPES" aria-label="Position sizing" @update:model-value="setSizing" />
          </FormField>
          <div class="form-grid">
            <FormInput
              id="v2-size"
              v-model="desk.order.sizingValue"
              :label="sizingLabel"
              type="number"
              min="0"
              :step="desk.order.sizingType === 'FIXED_LOTS' ? state.spec?.volume_step || 0.01 : 0.1"
              inputmode="decimal"
              help="Lots are recomputed from equity, stop distance and tick value."
            />
            <FormSelect id="v2-tp" v-model="desk.order.tp" label="Take-profit target" help="Only targets with reward/risk ≥ the floor pass.">
              <option v-for="(p, i) in targets" :key="i" :value="String(i)">TP {{ i + 1 }} · {{ money(p) }}</option>
            </FormSelect>
            <FormInput id="v2-spread" v-model="desk.order.spread" label="Max spread (points)" type="number" min="1" inputmode="numeric" />
            <FormInput id="v2-deviation" v-model="desk.order.deviation" label="Max deviation (points)" type="number" min="0" max="1000" inputmode="numeric" />
          </div>
          <div class="row" style="margin-top: 16px; gap: 10px; flex-wrap: wrap">
            <FormButton type="submit" variant="ghost" icon="shield" :loading="desk.checkBusy" loading-text="Checking…" :disabled="!!blocker">Run risk engine</FormButton>
            <FormButton variant="primary" icon="check" :disabled="!!blocker || !desk.preview?.valid || desk.checkBusy" @click="askExecute">Approve &amp; queue order</FormButton>
          </div>
          <FormError :message="desk.checkError" style="margin-top: 10px" />
        </form>

        <div v-if="desk.risk" class="panel" style="margin-top: 18px" aria-live="polite">
          <div class="panel-head">
            <h2>Risk engine</h2>
            <Badge :value="desk.risk.approved ? 'APPROVED' : 'NOT_APPROVED'" />
          </div>
          <div class="panel-body">
            <div v-if="risk" class="modal-summary" style="margin-bottom: 12px">
              <div><span>Volume</span><strong>{{ money(risk.volume) }} lots</strong></div>
              <div><span>Loss at stop</span><strong class="negative">{{ accountMoney(risk.estimated_loss, risk.currency) }}</strong></div>
              <div><span>Profit at target</span><strong class="positive">{{ accountMoney(risk.estimated_profit, risk.currency) }}</strong></div>
              <div><span>Equity at risk</span><strong>{{ money(risk.risk_percent_of_equity) }}%</strong></div>
            </div>
            <div v-if="rr != null" style="margin-bottom: 12px">
              <div class="row between small">
                <span class="muted">Reward / risk{{ risk?.net_reward_risk != null ? ' (net)' : '' }}</span>
                <span class="num">{{ rr.toFixed(2) }}R · floor {{ floor.toFixed(1) }}R</span>
              </div>
              <div class="rr-bar" role="img" :aria-label="`Reward to risk ${rr.toFixed(2)}, floor ${floor}`">
                <i :class="{ low: rr < floor }" :style="{ width: rrWidth }" /><b :style="{ left: floorLeft }" />
              </div>
            </div>
            <ul v-if="desk.risk.rejections?.length" class="small negative" style="margin: 0; padding-left: 16px">
              <li v-for="r in desk.risk.rejections" :key="r.code">{{ reasonText(r) }}</li>
            </ul>
            <ul v-if="desk.risk.warnings?.length" class="small" style="margin: 6px 0 0; padding-left: 16px">
              <li v-for="w in desk.risk.warnings" :key="w">{{ w }}</li>
            </ul>
            <p v-if="!desk.risk.approved" class="hint" style="margin-top: 8px">Not approved means wait. Adjust sizing or the target, or run consensus again after the next bar.</p>
          </div>
        </div>

        <div v-if="send" style="margin-top: 18px">
          <div class="row between" style="margin-bottom: 8px">
            <h3 class="small" style="margin: 0">Exact broker request</h3>
            <span class="hint">Snapshot {{ desk.preview.snapshot_updated_at ? datefmt(desk.preview.snapshot_updated_at) : '—' }}</span>
          </div>
          <div class="would-send">
            <div>Kind<strong>{{ humanize(send.kind) }}</strong></div>
            <div>Side<strong>{{ send.side }}</strong></div>
            <div v-if="send.order_type">Order type<strong>{{ humanize(send.order_type) }}</strong></div>
            <div>Volume<strong>{{ money(send.volume) }}</strong></div>
            <div>Price<strong>{{ money(send.price) }}</strong></div>
            <div>SL<strong>{{ money(send.sl) }}</strong></div>
            <div>TP<strong>{{ money(send.tp) }}</strong></div>
            <div>Deviation<strong>{{ send.deviation }} pts</strong></div>
            <div v-if="send.expiration">Expires<strong>{{ timefmt(send.expiration * 1000) }}</strong></div>
          </div>
          <p class="hint" style="margin-top: 8px">A preview is not an authorisation. The worker revalidates with live broker data before it submits.</p>
        </div>
      </template>

      <div v-else class="panel" aria-live="polite">
        <div class="panel-head">
          <h2>{{ humanize(cmd.kind) }} command</h2>
          <span class="row" style="gap: 6px"><Badge :value="cmd.state" /><span v-if="!isFinal(cmd)" class="spinner" aria-label="In progress" /></span>
        </div>
        <div class="panel-body">
          <p class="small muted" style="margin: 0 0 12px">
            <template v-if="!isFinal(cmd)">Queued for the worker. Not executed yet — this updates when the broker responds.</template>
            <template v-else-if="cmd.state === 'UNKNOWN'">The broker outcome is unknown. Do not retry; reconcile it in Activity.</template>
            <template v-else>{{ cmd.result?.error || 'The worker reported a final state.' }}</template>
          </p>
          <div class="row" style="gap: 10px; flex-wrap: wrap">
            <NuxtLink class="button ghost" to="/v2/monitor"><Icon name="monitor" />Open trade monitor</NuxtLink>
            <NuxtLink class="button ghost" to="/activity"><Icon name="activity" />Activity</NuxtLink>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
