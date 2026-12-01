<script setup lang="ts">
import { computed } from 'vue'
import { badgeTone } from '~/utils/format'

const props = defineProps<{ value?: string | null }>()
const tone = computed(() => badgeTone(props.value ?? ''))
// API states arrive as SCREAMING_CASE; show them in sentence case, keeping acronyms.
const ACRONYMS = new Set(['OK', 'SL', 'TP', 'MT5', 'API', 'AI', 'UTC'])
const label = computed(() =>
  (props.value ?? '—')
    .split('_')
    .map((w, i) => (ACRONYMS.has(w) ? w : i ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(' '),
)
</script>

<template>
  <span class="badge" :class="tone"><span class="dot" />{{ label }}</span>
</template>
