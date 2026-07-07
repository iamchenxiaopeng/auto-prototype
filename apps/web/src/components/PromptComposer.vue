<script setup lang="ts">
import { Loader2, WandSparkles } from 'lucide-vue-next'
import { computed } from 'vue'
import type { StyleProfile } from '../types'

const props = defineProps<{
  disabled: boolean
  loading: boolean
  mode: 'create' | 'iterate'
  styleProfiles: StyleProfile[]
  selectedStyleId?: string
}>()

const prompt = defineModel<string>({ required: true })

const emit = defineEmits<{
  submit: []
  updateStyle: [styleId: string]
}>()

const selectedProfile = computed(() => props.styleProfiles.find((profile) => profile.id === props.selectedStyleId))
const tokenSwatches = computed(() => {
  const colors = selectedProfile.value?.tokens.colors
  return colors ? [colors.primary, colors.success, colors.warning, colors.danger, colors.pageBg, colors.border] : []
})

function handleStyleChange(event: Event) {
  emit('updateStyle', (event.target as HTMLSelectElement).value)
}
</script>

<template>
  <form class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" @submit.prevent="$emit('submit')">
    <label class="text-sm font-semibold text-slate-700">
      {{ mode === 'create' ? '描述你要生成的原型' : '描述这次要修改的地方' }}
    </label>
    <textarea
      v-model="prompt"
      rows="4"
      class="mt-3 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-800 transition focus:border-accent focus:bg-white"
      placeholder="例如：做一个面向设计师的作品集首页，包含筛选、项目详情弹层和移动端适配"
      :disabled="disabled || loading"
    />
    <div class="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label class="text-xs font-semibold text-slate-600">UI 风格规范</label>
      <select
        class="mt-2 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 disabled:bg-slate-100"
        :disabled="disabled || loading || mode === 'iterate'"
        :value="selectedStyleId"
        @change="handleStyleChange"
      >
        <option v-for="profile in styleProfiles" :key="profile.id" :value="profile.id">
          {{ profile.name }}
        </option>
      </select>
      <p class="mt-2 text-xs leading-5 text-slate-500">
        {{ selectedProfile?.description || '新建项目时选择风格，迭代时默认沿用项目风格。' }}
      </p>
      <div v-if="selectedProfile" class="mt-3 flex items-center justify-between gap-3">
        <div class="flex items-center gap-1.5">
          <span
            v-for="color in tokenSwatches"
            :key="color"
            class="h-4 w-4 rounded border border-slate-200"
            :style="{ backgroundColor: color }"
          />
        </div>
        <span class="text-xs font-semibold text-slate-500">
          {{ mode === 'iterate' ? '已锁定项目风格' : '生成时注入风格规范' }}
        </span>
      </div>
    </div>
    <div class="mt-4 flex items-center justify-between gap-3">
      <p class="text-xs text-slate-500">生成的是静态 HTML 原型，可交互但不接真实业务数据。</p>
      <button
        class="inline-flex shrink-0 items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 active:translate-y-px disabled:cursor-not-allowed disabled:bg-slate-300"
        :disabled="disabled || loading"
      >
        <Loader2 v-if="loading" class="animate-spin" :size="16" />
        <WandSparkles v-else :size="16" />
        {{ mode === 'create' ? '生成原型' : '迭代版本' }}
      </button>
    </div>
  </form>
</template>
