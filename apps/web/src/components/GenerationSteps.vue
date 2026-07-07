<script setup lang="ts">
import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-vue-next'
import { computed } from 'vue'

type ActiveStage = 'planning' | 'manifest' | 'generating' | 'validating' | 'ready'
type Stage = 'idle' | ActiveStage | 'error'

const props = defineProps<{
  stage: Stage
  loading: boolean
  mode: 'create' | 'iterate'
  filesCount: number
  generatingPath?: string
  draftReady: boolean
}>()

const stepOrder: ActiveStage[] = ['planning', 'manifest', 'generating', 'validating', 'ready']

// 根据后端流式阶段推导步骤状态，保证上一步完成、当前步 loading、后续步等待。
const steps = computed(() => {
  const currentIndex = props.stage === 'error' ? 0 : props.draftReady ? stepOrder.length - 1 : props.stage === 'idle' ? -1 : stepOrder.indexOf(props.stage)
  return stepOrder.map((stage, index) => ({
    stage,
    status: getStatus(index, currentIndex),
    ...getStepCopy(stage)
  }))
})

function getStatus(index: number, currentIndex: number) {
  if (props.stage === 'error') return index === currentIndex ? 'failed' : index < currentIndex ? 'done' : 'pending'
  if (props.draftReady) return 'done'
  if (index < currentIndex) return 'done'
  if (index === currentIndex && props.loading) return 'loading'
  return 'pending'
}

function getStepCopy(stage: ActiveStage) {
  const copies = {
    planning: {
      title: props.mode === 'create' ? '分析需求' : '分析修改范围',
      description: props.mode === 'create' ? '理解需求并套用 UI 风格规范' : '读取当前版本并判断最小改动'
    },
    manifest: {
      title: '规划文件',
      description: props.filesCount ? `已规划 ${props.filesCount} 个文件` : '确定 HTML、CSS、JS 文件清单'
    },
    generating: {
      title: '生成代码',
      description: props.generatingPath ? `正在生成 ${props.generatingPath}` : '等待代码内容流式输出'
    },
    validating: {
      title: '检查与修复',
      description: '检查白屏、资源、JS 错误和 UI 风格统一'
    },
    ready: {
      title: '生成草稿',
      description: '草稿已可预览，确认后保存为版本'
    }
  }
  return copies[stage]
}
</script>

<template>
  <section class="rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
    <div class="mb-4">
      <h2 class="text-base font-semibold text-slate-900">生成进度</h2>
      <p class="mt-1 text-xs leading-5 text-slate-500">开始生成后，这里会实时显示当前步骤。</p>
    </div>

    <ol class="space-y-3">
      <li v-for="step in steps" :key="step.stage" class="flex gap-3">
        <div class="pt-0.5">
          <CheckCircle2 v-if="step.status === 'done'" class="text-teal-600" :size="18" />
          <Loader2 v-else-if="step.status === 'loading'" class="animate-spin text-accent" :size="18" />
          <XCircle v-else-if="step.status === 'failed'" class="text-red-500" :size="18" />
          <Circle v-else class="text-slate-300" :size="18" />
        </div>
        <div class="min-w-0 flex-1">
          <div
            class="font-semibold"
            :class="step.status === 'pending' ? 'text-slate-400' : step.status === 'failed' ? 'text-red-600' : 'text-slate-800'"
          >
            {{ step.title }}
          </div>
          <p class="mt-0.5 text-xs leading-5" :class="step.status === 'pending' ? 'text-slate-400' : 'text-slate-500'">
            {{ step.description }}
          </p>
        </div>
      </li>
    </ol>
  </section>
</template>
