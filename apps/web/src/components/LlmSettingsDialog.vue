<script setup lang="ts">
import { Eye, EyeOff, Save, X } from 'lucide-vue-next'
import { reactive, ref, watch } from 'vue'
import type { LlmConfig } from '../types'

const props = defineProps<{
  open: boolean
  config: LlmConfig
}>()

const emit = defineEmits<{
  close: []
  save: [config: LlmConfig]
}>()

const form = reactive<LlmConfig>({ baseUrl: '', apiKey: '', model: '' })
const showKey = ref(false)

watch(
  () => [props.open, props.config],
  () => {
    form.baseUrl = props.config.baseUrl ?? ''
    form.apiKey = props.config.apiKey ?? ''
    form.model = props.config.model ?? ''
  },
  { immediate: true, deep: true }
)

function submit() {
  emit('save', {
    baseUrl: form.baseUrl?.trim(),
    apiKey: form.apiKey?.trim(),
    model: form.model?.trim()
  })
}

function clearConfig() {
  form.baseUrl = ''
  form.apiKey = ''
  form.model = ''
  submit()
}
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
    <section class="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
      <header class="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h2 class="text-base font-semibold text-slate-950">大模型设置</h2>
          <p class="mt-1 text-xs text-slate-500">配置自己的 OpenAI-compatible 模型网关，仅保存在当前浏览器。</p>
        </div>
        <button class="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" @click="$emit('close')">
          <X :size="18" />
        </button>
      </header>

      <div class="space-y-4 px-5 py-5">
        <label class="block">
          <span class="text-sm font-medium text-slate-700">Base URL</span>
          <input
            v-model="form.baseUrl"
            class="mt-2 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-teal-100"
            placeholder="https://your-api.example.com/v1"
          />
        </label>

        <label class="block">
          <span class="text-sm font-medium text-slate-700">API Key</span>
          <div class="mt-2 flex h-10 overflow-hidden rounded-lg border border-slate-200 focus-within:border-accent focus-within:ring-2 focus-within:ring-teal-100">
            <input
              v-model="form.apiKey"
              class="min-w-0 flex-1 px-3 text-sm outline-none"
              :type="showKey ? 'text' : 'password'"
              placeholder="sk-..."
            />
            <button class="border-l border-slate-200 px-3 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900" @click="showKey = !showKey">
              <EyeOff v-if="showKey" :size="16" />
              <Eye v-else :size="16" />
            </button>
          </div>
        </label>

        <label class="block">
          <span class="text-sm font-medium text-slate-700">Model</span>
          <input
            v-model="form.model"
            class="mt-2 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-teal-100"
            placeholder="qwen3.7-plus"
          />
        </label>

        <div class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
          API Key 会随生成请求发送到本项目后端用于调用模型，不会保存到项目版本或数据库。生产环境请确保站点使用 HTTPS。
        </div>
      </div>

      <footer class="flex items-center justify-between border-t border-slate-200 px-5 py-4">
        <button class="rounded-lg px-3 py-2 text-sm text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" @click="clearConfig">清空配置</button>
        <div class="flex gap-2">
          <button class="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50" @click="$emit('close')">取消</button>
          <button class="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-700" @click="submit">
            <Save :size="16" />
            保存设置
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>
