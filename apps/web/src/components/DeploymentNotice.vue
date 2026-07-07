<script setup lang="ts">
import { CheckCircle2, Copy, ExternalLink } from 'lucide-vue-next'

defineProps<{ url: string }>()

defineEmits<{
  copy: []
  preview: []
}>()
</script>

<template>
  <section class="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">
    <div class="flex items-start gap-2">
      <CheckCircle2 class="mt-0.5 shrink-0" :size="16" />
      <div class="min-w-0 flex-1">
        <div class="font-semibold">部署地址已生成</div>
        <div class="mt-1 truncate text-xs text-teal-700">{{ url }}</div>
        <div class="mt-3 flex gap-2">
          <button class="inline-flex items-center gap-1.5 rounded-md border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-700 hover:border-teal-400" @click="$emit('copy')">
            <Copy :size="13" />
            复制地址
          </button>
          <button class="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800" @click="$emit('preview')">
            <ExternalLink :size="13" />
            点击预览
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
