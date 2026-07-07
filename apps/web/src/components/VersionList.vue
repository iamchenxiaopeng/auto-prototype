<script setup lang="ts">
import { Clock3 } from 'lucide-vue-next'
import type { ProjectVersion } from '../types'

defineProps<{
  versions: ProjectVersion[]
  selectedId?: string
}>()

defineEmits<{
  select: [version: ProjectVersion]
}>()
</script>

<template>
  <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <div class="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700">
      <Clock3 :size="16" />
      历史版本
    </div>
    <div class="grid gap-2">
      <button
        v-for="version in versions"
        :key="version.id"
        class="rounded-lg border p-3 text-left text-sm transition active:translate-y-px"
        :class="version.id === selectedId ? 'border-accent bg-teal-50' : 'border-slate-200 hover:bg-slate-50'"
        @click="$emit('select', version)"
      >
        <span class="block font-semibold text-slate-800">{{ version.summary }}</span>
        <span class="mt-1 block line-clamp-2 text-xs leading-5 text-slate-500">{{ version.prompt }}</span>
      </button>
    </div>
  </section>
</template>
