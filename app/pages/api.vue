<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { ENDPOINTS, V2_ENDPOINTS } from '~/utils/api'

const { state } = useWorkspace()

const groups = computed(() => [...new Set(ENDPOINTS.map((e) => e[0]))])
const endpointsFor = (g: string) => ENDPOINTS.filter((e) => e[0] === g)

// Routes whose OpenAPI operation requires the Idempotency-Key header
// (v2 /orders/cancel needs it only for a broker pending order).
const KEYED = new Set([
  'v1 POST /orders',
  'v1 POST /orders/pending/{ticket}/cancel',
  'v1 POST /positions/{ticket}/close',
  'v1 PATCH /positions/{ticket}/protection',
  'v2 POST /orders/execute',
])
const keyed = (v: string, e: string[]) => KEYED.has(`${v} ${e[1]} ${e[2]}`)
const total = ENDPOINTS.length + V2_ENDPOINTS.length + 1
</script>

<template>
  <div>
    <PageHeading title="API reference" :desc="`All ${total} routes of the Gold Market & MT5 API v0.2.0 this workspace uses.`">
      <a v-if="state.mode === 'api'" class="button ghost" :href="`${state.base}/docs`" target="_blank" rel="noopener"><Icon name="external" />Open Swagger</a>
    </PageHeading>

    <div class="notice" style="margin-bottom: 20px">
      <Icon name="code" /> Workspace routes use <code>/api/v1</code>, the strategy engine <code>/api/v2</code>; none needs an API key. Every flow starts with <code>POST /mt5/connections</code>; its <code>id</code> travels as <code>connection_id</code> (query on GET, body on POST). Worker health, connections and AI config are owner-wide and take no <code>connection_id</code>. Routes marked <span class="tag">Idempotency-Key</span> require that header.
    </div>

    <section v-for="g in groups" :key="g" class="panel api-group">
      <div class="panel-head"><h2>{{ g }}</h2><span class="tag">{{ endpointsFor(g).length }} endpoints</span></div>
      <div v-for="e in endpointsFor(g)" :key="e[1] + e[2]" class="api-row">
        <span class="method" :class="e[1].toLowerCase()">{{ e[1] }}</span>
        <code>/api/v1{{ e[2] }}</code>
        <span>{{ e[3] }}<span v-if="keyed('v1', e)" class="tag" style="margin-left: 8px">Idempotency-Key</span></span>
      </div>
    </section>

    <section class="panel api-group">
      <div class="panel-head"><h2>Strategy engine · v2</h2><span class="tag">{{ V2_ENDPOINTS.length }} endpoints</span></div>
      <div v-for="e in V2_ENDPOINTS" :key="e[1] + e[2]" class="api-row">
        <span class="method" :class="e[1].toLowerCase()">{{ e[1] }}</span>
        <code>/api/v2{{ e[2] }}</code>
        <span>{{ e[3] }}<span v-if="keyed('v2', e)" class="tag" style="margin-left: 8px">Idempotency-Key</span></span>
      </div>
      <div class="panel-body hint">Deterministic regime → consensus → risk → preview → owner approval. No AI provider is called. <code>/orders/execute</code> needs an <code>Idempotency-Key</code>; a pending-order cancel does too.</div>
    </section>

    <section class="panel api-group">
      <div class="panel-head"><h2>Service health &amp; documentation</h2></div>
      <div class="api-row"><span class="method">GET</span><code>/health</code><span>Database-backed service health</span></div>
      <div class="api-row"><span class="method">GET</span><code>/docs · /openapi.json</code><span>Swagger UI and OpenAPI schema</span></div>
    </section>

    <div class="notice amber"><Icon name="info" /> Errors return <code>detail.code</code> (stable) and <code>detail.message</code>. 202 means queued, not executed. Provider credentials and risk limits remain server-managed; UNKNOWN orders are never retried automatically.</div>
    <AppFooter />
  </div>
</template>
