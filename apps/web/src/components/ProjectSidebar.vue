<script setup lang="ts">
import { FileText, Plus, Settings, Trash2 } from 'lucide-vue-next'
import type { Project } from '../types'

defineProps<{
  projects: Project[]
  selectedId?: string
}>()

defineEmits<{
  select: [project: Project]
  newProject: []
  deleteProject: [project: Project]
  configure: []
}>()
</script>

<template>
  <aside class="flex h-full w-full flex-col border-r border-slate-200 bg-white">
    <div class="border-b border-slate-200 p-5">
      <div class="flex items-center justify-between">
        <div>
          <p class="text-sm font-semibold text-accent">Auto Prototype</p>
          <h1 class="mt-1 text-xl font-semibold tracking-tight">原型工作台</h1>
        </div>
        <button
          class="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:border-accent hover:text-accent active:translate-y-px"
          title="新建项目"
          @click="$emit('newProject')"
        >
          <Plus :size="18" />
        </button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      <div
        v-for="project in projects"
        :key="project.id"
        class="group mb-2 flex w-full items-start gap-2 rounded-lg border p-3 text-left transition"
        :class="
          project.id === selectedId
            ? 'border-accent bg-teal-50 text-slate-950'
            : 'border-transparent bg-white text-slate-600 hover:border-slate-200 hover:bg-slate-50'
        "
      >
        <button class="flex min-w-0 flex-1 items-start gap-3 text-left active:translate-y-px" @click="$emit('select', project)">
          <FileText class="mt-0.5 shrink-0" :size="18" />
          <span class="min-w-0">
          <span class="block truncate text-sm font-semibold">{{ project.name }}</span>
          <span class="mt-1 block text-xs text-slate-500">{{ project.versions.length }} 个版本</span>
          </span>
        </button>
        <button
          class="rounded-md p-1.5 text-slate-400 opacity-100 transition hover:bg-red-50 hover:text-red-600 lg:opacity-0 lg:group-hover:opacity-100"
          title="删除项目"
          @click.stop="$emit('deleteProject', project)"
        >
          <Trash2 :size="16" />
        </button>
      </div>

      <div v-if="!projects.length" class="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
        还没有项目，输入需求即可生成第一个原型。
      </div>
    </div>

    <div class="border-t border-slate-200 p-3">
      <button
        class="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-accent hover:bg-teal-50 hover:text-accent active:translate-y-px"
        title="设置大模型"
        @click="$emit('configure')"
      >
        <Settings :size="16" />
        <span>大模型设置</span>
      </button>
    </div>
  </aside>
</template>
