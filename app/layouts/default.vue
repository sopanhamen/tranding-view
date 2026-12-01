<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { useWorkspace, ROUTE_PATHS, type RouteName } from '~/composables/useWorkspace'
import { timefmt, esc } from '~/utils/format'

const { state, openModal, go, refreshData, startBackgroundSync, stopBackgroundSync, exposureBlocked } = useWorkspace()
const route = useRoute()
const isPhone = useMediaQuery('(max-width:600px)')

const routeTitles: Record<RouteName, string> = {
  market: 'Market workspace',
  analysis: 'AI analysis',
  plans: 'Trade plans',
  positions: 'Positions',
  activity: 'Activity',
  performance: 'Performance',
  connection: 'Connection',
  api: 'API reference',
  desk: 'Decision desk',
  strategies: 'Strategies',
  monitor: 'Trade monitor',
  journal: 'Strategy journal',
}

const pathToRoute = Object.fromEntries(
  Object.entries(ROUTE_PATHS).map(([name, path]) => [path, name]),
) as Record<string, RouteName>

const currentRoute = computed<RouteName>(() => pathToRoute[route.path] ?? 'market')

// Keep the store's route in sync with the real router + reset mobile menu and
// the document title on navigation (the controller did this in navigate()).
watch(
  currentRoute,
  (name) => {
    state.route = name
    state.menu = false
    if (typeof document !== 'undefined') document.title = `${routeTitles[name]} — Aurum`
  },
  { immediate: true },
)

const monitoringCount = computed(() => state.plans.filter((p) => p.state === 'MONITORING').length)

const links = computed(() => [
  { route: 'market' as RouteName, label: 'Market workspace', icon: 'chart' },
  { route: 'analysis' as RouteName, label: 'AI analysis', icon: 'spark' },
  { route: 'plans' as RouteName, label: 'Trade plans', icon: 'plans', count: monitoringCount.value },
  { route: 'positions' as RouteName, label: 'Positions', icon: 'positions', count: state.positions.length },
  { route: 'activity' as RouteName, label: 'Activity', icon: 'activity' },
  { route: 'performance' as RouteName, label: 'Performance', icon: 'history' },
])

// Worker freshness for the sidebar terminal card.
const terminal = computed(() => {
  if (!state.api) return { ok: false, title: 'Not connected', detail: 'Connect an MT5 account' }
  const h = state.health
  if (!h?.fresh) return { ok: false, title: 'MT5 worker offline', detail: 'History only · trading paused' }
  const age = Math.round(h.snapshot_age_seconds ?? 0)
  return { ok: true, title: 'MT5 terminal', detail: `Snapshot ${age}s old` }
})

// v2: the deterministic regime-routed pipeline (no AI).
const engineLinks = [
  { route: 'desk' as RouteName, label: 'Decision desk', icon: 'crosshair' },
  { route: 'strategies' as RouteName, label: 'Strategies', icon: 'filter' },
  { route: 'monitor' as RouteName, label: 'Trade monitor', icon: 'monitor' },
  { route: 'journal' as RouteName, label: 'Strategy journal', icon: 'bars' },
]

const manageLinks = [
  { route: 'connection' as RouteName, label: 'Connection', icon: 'plug' },
  { route: 'api' as RouteName, label: 'API reference', icon: 'code' },
]

const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined

function onModeChip() {
  if (!state.api) openModal({ type: 'settings' })
  else go('connection')
}

onMounted(() => {
  startBackgroundSync()
  clock = setInterval(() => (now.value = Date.now()), 30000)
})
onUnmounted(() => {
  stopBackgroundSync()
  clearInterval(clock)
})
</script>

<template>
  <div class="shell" :class="{ 'menu-open': state.menu }">
    <button class="drawer-backdrop" aria-label="Close navigation" @click="state.menu = false" />

    <aside class="sidebar" aria-label="Main navigation" :inert="isPhone && !state.menu">
      <NuxtLink class="brand" to="/"><span class="brand-mark"><Icon name="trend" /></span><span>aurum<span class="gold">.</span></span></NuxtLink>
      <p class="nav-label">Workspace</p>
      <nav class="nav">
        <NuxtLink
          v-for="l in links"
          :key="l.route"
          :to="ROUTE_PATHS[l.route]"
          :class="{ active: currentRoute === l.route }"
          :aria-label="l.label"
          :aria-current="currentRoute === l.route ? 'page' : undefined"
        >
          <Icon :name="l.icon" /><span>{{ l.label }}</span>
          <span v-if="l.count !== undefined" class="count">{{ l.count }}</span>
        </NuxtLink>
      </nav>
      <div class="nav-divider" />
      <p class="nav-label">Strategy engine <span class="tag">v2</span></p>
      <nav class="nav">
        <NuxtLink
          v-for="l in engineLinks"
          :key="l.route"
          :to="ROUTE_PATHS[l.route]"
          :class="{ active: currentRoute === l.route }"
          :aria-label="l.label"
          :aria-current="currentRoute === l.route ? 'page' : undefined"
        >
          <Icon :name="l.icon" /><span>{{ l.label }}</span>
        </NuxtLink>
      </nav>
      <div class="nav-divider" />
      <p class="nav-label">Manage</p>
      <nav class="nav">
        <NuxtLink
          v-for="l in manageLinks"
          :key="l.route"
          :to="ROUTE_PATHS[l.route]"
          :class="{ active: currentRoute === l.route }"
          :aria-label="l.label"
          :aria-current="currentRoute === l.route ? 'page' : undefined"
        >
          <Icon :name="l.icon" /><span>{{ l.label }}</span>
        </NuxtLink>
      </nav>
      <div class="sidebar-bottom">
        <div class="terminal-mini">
          <div class="row between">
            <span class="row"><span class="dot" :class="terminal.ok ? 'positive' : 'negative'" />{{ terminal.title }}</span>
            <span v-if="state.account.mode" class="badge" :class="state.account.mode === 'real' ? 'red' : 'amber'">{{ state.account.mode.charAt(0).toUpperCase() + state.account.mode.slice(1) }}</span>
          </div>
          <div class="row between muted small">
            <span class="num">{{ esc(state.account.login ?? '—') }}</span>
            <span>{{ terminal.detail }}</span>
          </div>
        </div>
        <div class="sidebar-user">
          <div class="avatar">PM</div>
          <div class="grow"><p>Panha's workspace</p><small>Personal trading account</small></div>
          <FormIconButton icon="settings" label="Open workspace settings" @click="openModal({ type: 'settings' })" />
        </div>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar">
        <div class="row">
          <FormIconButton class="mobile-menu" icon="menu" label="Open navigation" :aria-expanded="state.menu" @click="state.menu = !state.menu" />
          <div class="breadcrumb"><span>Workspace</span><span class="subtle">/</span><span>{{ routeTitles[currentRoute] }}</span></div>
        </div>
        <div class="topbar-actions">
          <time class="num muted">{{ timefmt(now) }} <span class="subtle">UTC+7</span></time>
          <button class="mode-chip" @click="onModeChip">
            <span class="dot" />{{
              !state.api
                ? 'Not connected'
                : state.account.mode === 'real'
                  ? 'Real account'
                  : state.brokerBackend === 'mock'
                    ? 'API · mock broker'
                    : 'MT5 demo account'
            }}<Icon name="down" />
          </button>
          <div class="separator" />
          <FormIconButton icon="settings" label="Connection settings" @click="openModal({ type: 'settings' })" />
        </div>
      </header>

      <main id="main" class="content" tabindex="-1">
        <div v-if="state.networkError" class="status-banner red">
          <Icon name="info" />
          <div><strong>Connection needs attention</strong><p>{{ state.networkError }} Trading actions are paused.</p></div>
          <FormButton variant="ghost" @click="refreshData()">Retry</FormButton>
        </div>
        <div v-else-if="!state.api" class="status-banner">
          <Icon name="plug" />
          <div><strong>Not connected</strong><p>Connect your MT5 account to load market data, positions and history from the API.</p></div>
          <FormButton variant="ghost" @click="openModal({ type: 'settings' })">Connect</FormButton>
        </div>
        <div v-else-if="exposureBlocked()" class="status-banner red">
          <Icon name="lock" />
          <div><strong>New entries are blocked</strong><p>{{ state.health?.uncertain_commands || 1 }} command(s) have an uncertain broker outcome. Reconcile before opening another trade. Closes and cancellations still work.</p></div>
          <NuxtLink class="button ghost" to="/activity">Inspect activity</NuxtLink>
        </div>
        <slot />
      </main>
    </div>
  </div>
</template>
