<script setup lang="ts">
import { computed } from 'vue'
import { CONSENSUS_CHECKS } from '~/utils/api'

// The five signal-validation checks in server order. A check the server did
// not report (it stops at the first failure) shows as not reached.
const props = defineProps<{ checks: { code: string; passed: boolean; message: string }[] }>()

const stations = computed(() =>
  CONSENSUS_CHECKS.map(([code, label]) => {
    const c = props.checks?.find((x) => x.code === code)
    return { code, label, state: !c ? 'skip' : c.passed ? 'pass' : 'fail', message: c?.message ?? 'Not reached' }
  }),
)
</script>

<template>
  <ol class="pipeline" aria-label="Consensus checks">
    <li v-for="s in stations" :key="s.code" :class="s.state">
      <b>{{ s.label }}<span class="sr-only">, {{ s.state === 'pass' ? 'passed' : s.state === 'fail' ? 'failed' : 'not reached' }}</span></b>
      <p>{{ s.message }}</p>
    </li>
  </ol>
</template>
