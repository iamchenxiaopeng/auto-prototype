<script setup lang="ts">
import { AlertCircle, CheckCircle2, X, Wrench } from 'lucide-vue-next'
import type { PrototypeValidation } from '../types'

defineProps<{
  open: boolean
  validation?: PrototypeValidation
  repairing: boolean
  repairingPath?: string
  canRepair: boolean
}>()

defineEmits<{
  close: []
  repair: []
}>()
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <section class="flex max-h-[78vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <header class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 class="text-base font-semibold text-slate-900">检测结果</h3>
            <p class="mt-1 text-xs text-slate-500">包含静态结构、资源引用、运行时和 UI 风格检查</p>
          </div>
          <button class="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" @click="$emit('close')">
            <X :size="18" />
          </button>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto p-5">
          <div
            v-for="check in validation?.checks ?? []"
            :key="`${check.name}-${check.message}`"
            class="mb-3 rounded-lg border p-3 text-sm last:mb-0"
            :class="check.status === 'failed' ? 'border-red-200 bg-red-50' : check.status === 'warning' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'"
          >
            <div class="flex items-start gap-2">
              <AlertCircle v-if="check.status === 'failed'" class="mt-0.5 shrink-0 text-red-600" :size="16" />
              <AlertCircle v-else-if="check.status === 'warning'" class="mt-0.5 shrink-0 text-amber-600" :size="16" />
              <CheckCircle2 v-else class="mt-0.5 shrink-0 text-teal-600" :size="16" />
              <div class="min-w-0 flex-1">
                <div class="font-semibold text-slate-800">{{ check.name }}</div>
                <p class="mt-1 break-words text-xs leading-5 text-slate-600">{{ check.message }}</p>
              </div>
            </div>
          </div>
          <div v-if="!validation" class="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            暂无检测结果
          </div>
        </div>

        <footer class="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
          <div class="min-w-0">
            <span
              v-if="validation"
              class="rounded-md px-2.5 py-1 text-xs font-semibold"
              :class="validation.status === 'failed' ? 'bg-red-50 text-red-700' : validation.status === 'warning' ? 'bg-amber-50 text-amber-700' : 'bg-teal-50 text-teal-700'"
            >
              {{ validation.status === 'failed' ? '检查失败' : validation.status === 'warning' ? '有警告' : '检查通过' }}
            </span>
            <p v-if="repairing" class="mt-2 truncate text-xs text-slate-500">
              正在流式修复 {{ repairingPath || '检测失败项' }}
            </p>
          </div>
          <button
            v-if="validation?.status === 'failed'"
            class="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            :disabled="!canRepair || repairing"
            @click="$emit('repair')"
          >
            <Wrench :size="16" />
            {{ repairing ? '修复中' : '一键修复' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
