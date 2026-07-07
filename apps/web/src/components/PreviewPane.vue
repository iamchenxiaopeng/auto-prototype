<script setup lang="ts">
import { Download, ExternalLink, Rocket, Save } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import ValidationDialog from './ValidationDialog.vue'
import type { GeneratedFile } from '../types'
import type { PrototypeValidation } from '../types'

const props = defineProps<{
  src?: string
  files: GeneratedFile[]
  activeFilePath?: string
  generatingPath?: string
  canExport: boolean
  canSave: boolean
  deployUrl?: string
  streaming: boolean
  repairing: boolean
  validation?: PrototypeValidation
}>()

defineEmits<{
  download: []
  deploy: []
  repair: []
  save: []
  selectFile: [path: string]
}>()

const activeFile = computed(() => props.files.find((file) => file.path === props.activeFilePath) ?? props.files[0])
const codeBlock = ref<HTMLElement>()
const validationOpen = ref(false)

watch(
  () => [activeFile.value?.path, activeFile.value?.content],
  async () => {
    if (!props.streaming) return
    await nextTick()
    if (codeBlock.value) codeBlock.value.scrollTop = codeBlock.value.scrollHeight
  }
)
</script>

<template>
  <section class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
      <div>
        <h2 class="text-sm font-semibold text-slate-800">实时预览</h2>
        <p class="text-xs text-slate-500">iframe 沙箱隔离生成内容</p>
      </div>
      <div class="flex items-center gap-2">
        <span
          v-if="validation"
          class="rounded-md px-2.5 py-1 text-xs font-semibold"
          :class="validation.status === 'failed' ? 'bg-red-50 text-red-700' : validation.status === 'warning' ? 'bg-amber-50 text-amber-700' : 'bg-teal-50 text-teal-700'"
        >
          {{ validation.status === 'failed' ? '检查失败' : validation.status === 'warning' ? '有警告' : '检查通过' }}
        </span>
        <button
          v-if="validation"
          class="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-accent hover:text-accent"
          @click="validationOpen = true"
        >
          检测结果
        </button>
        <button
          class="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 active:translate-y-px disabled:cursor-not-allowed disabled:bg-slate-300"
          :disabled="!canSave || streaming"
          @click="$emit('save')"
        >
          <Save :size="16" />
          保存
        </button>
        <button
          class="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-accent hover:text-accent active:translate-y-px disabled:cursor-not-allowed disabled:text-slate-300"
          :disabled="!canExport || streaming"
          @click="$emit('download')"
        >
          <Download :size="16" />
          下载
        </button>
        <button
          class="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 active:translate-y-px disabled:cursor-not-allowed disabled:bg-slate-300"
          :disabled="!canExport || streaming"
          @click="$emit('deploy')"
        >
          <Rocket :size="16" />
          部署
        </button>
      </div>
    </div>

    <div class="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)_minmax(160px,220px)] gap-4 overflow-hidden p-4">
      <iframe
        v-if="src"
        class="h-full w-full min-w-0 rounded-lg border border-slate-200 bg-white"
        sandbox="allow-scripts allow-forms allow-popups"
        :src="src"
      />
      <div v-else class="grid place-items-center rounded-lg border border-dashed border-slate-300 text-sm text-slate-500">
        生成后将在这里预览。
      </div>

      <div class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
        <div class="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-3 py-2">
          <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            <button
              v-for="file in files"
              :key="file.path"
              class="shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition"
              :class="file.path === activeFile?.path ? 'bg-white text-slate-950' : 'text-slate-400 hover:bg-white/10 hover:text-white'"
              @click="$emit('selectFile', file.path)"
            >
              {{ file.path }}
              <span v-if="file.path === generatingPath" class="ml-1 text-teal-400">生成中</span>
            </button>
            <span v-if="!files.length" class="text-xs font-semibold text-slate-300">index.html</span>
          </div>
          <a v-if="deployUrl && !streaming" class="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-teal-300" :href="deployUrl" target="_blank">
            打开地址
            <ExternalLink :size="13" />
          </a>
        </div>
        <pre ref="codeBlock" class="min-h-0 max-w-full flex-1 overflow-auto p-3 text-xs leading-5 text-slate-200">{{ activeFile?.content || '暂无代码' }}</pre>
      </div>
    </div>
    <ValidationDialog
      :open="validationOpen"
      :validation="validation"
      :repairing="repairing"
      :repairing-path="generatingPath"
      :can-repair="canSave && !streaming"
      @close="validationOpen = false"
      @repair="$emit('repair')"
    />
  </section>
</template>
