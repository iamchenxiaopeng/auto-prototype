<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AlertCircle, CheckCircle2 } from 'lucide-vue-next'
import { api, downloadUrl, draftPreviewUrl, previewUrl, type StreamEvent } from './api'
import PreviewPane from './components/PreviewPane.vue'
import DeploymentNotice from './components/DeploymentNotice.vue'
import GenerationSteps from './components/GenerationSteps.vue'
import LlmSettingsDialog from './components/LlmSettingsDialog.vue'
import ProjectSidebar from './components/ProjectSidebar.vue'
import PromptComposer from './components/PromptComposer.vue'
import VersionList from './components/VersionList.vue'
import { useLlmConfig } from './composables/useLlmConfig'
import { runRuntimeValidation } from './runtimeValidation'
import type { Project, ProjectVersion, PrototypeValidation, StyleProfile } from './types'

const projects = ref<Project[]>([])
const styleProfiles = ref<StyleProfile[]>([])
const selectedStyleProfileId = ref('element-enterprise-clean')
const selectedProjectId = ref<string>()
const selectedVersionId = ref<string>()
const promptText = ref('')
const loading = ref(false)
const repairing = ref(false)
const errorMessage = ref('')
const noticeMessage = ref('')
const activeFilePath = ref<string>()
const generatingPath = ref<string>()
const streamingFiles = ref<ProjectVersion['files']>([])
const draftId = ref<string>()
const draftValidation = ref<PrototypeValidation>()
const previewRevision = ref(0)
const generationStage = ref<'idle' | 'planning' | 'manifest' | 'generating' | 'validating' | 'ready' | 'error'>('idle')
const llmSettingsOpen = ref(false)
const { llmConfig, activeLlmConfig, saveLlmConfig: persistLlmConfig } = useLlmConfig()

const selectedProject = computed(() => projects.value.find((project) => project.id === selectedProjectId.value))

const selectedVersion = computed(() => {
  const project = selectedProject.value
  if (!project) return undefined
  return project.versions.find((version) => version.id === selectedVersionId.value) ?? project.versions[0]
})

const currentFiles = computed(() => (streamingFiles.value.length ? streamingFiles.value : selectedVersion.value?.files ?? []))
const deploymentUrl = computed(() => selectedVersion.value?.deploymentUrl)

const currentPreviewUrl = computed(() => {
  previewRevision.value
  if (draftId.value) return draftPreviewUrl(draftId.value)
  const project = selectedProject.value
  const version = selectedVersion.value
  return project && version ? previewUrl(project.id, version.id) : undefined
})

const mode = computed(() => (selectedProject.value ? 'iterate' : 'create'))

onMounted(loadInitialData)

async function loadInitialData() {
  const [projectList, profiles] = await Promise.all([api.listProjects(), api.listStyleProfiles()])
  projects.value = projectList
  styleProfiles.value = profiles
  selectedStyleProfileId.value = profiles[0]?.id ?? selectedStyleProfileId.value
  if (projects.value[0]) selectProject(projects.value[0])
}

function selectProject(project: Project) {
  selectedProjectId.value = project.id
  selectedVersionId.value = project.currentVersionId ?? project.versions[0]?.id
  selectedStyleProfileId.value = project.styleProfileId ?? project.versions[0]?.styleProfileId ?? selectedStyleProfileId.value
  activeFilePath.value = project.versions[0]?.files[0]?.path
  clearDraft()
  promptText.value = ''
  clearMessage()
}

function startNewProject() {
  selectedProjectId.value = undefined
  selectedVersionId.value = undefined
  activeFilePath.value = undefined
  selectedStyleProfileId.value = styleProfiles.value[0]?.id ?? selectedStyleProfileId.value
  clearDraft()
  promptText.value = ''
  clearMessage()
}

async function submitPrompt() {
  if (!promptText.value.trim()) return
  loading.value = true
  clearDraft()
  generatingPath.value = undefined
  generationStage.value = 'planning'
  clearMessage()

  try {
    const prompt = promptText.value.trim()
    if (!selectedProject.value) {
      await api.streamCreateProject({ prompt, styleProfileId: selectedStyleProfileId.value, llmConfig: activeLlmConfig() }, handleStreamEvent)
      noticeMessage.value = '草稿已生成并完成检查，请确认后保存。'
      return
    }

    await api.streamGenerateVersion(selectedProject.value.id, {
      prompt,
      baseVersionId: selectedVersion.value?.id,
      llmConfig: activeLlmConfig()
    }, handleStreamEvent)
    promptText.value = ''
    noticeMessage.value = '草稿已生成并完成检查，请确认后保存。'
  } catch (error) {
    generationStage.value = 'error'
    errorMessage.value = error instanceof Error ? error.message : '生成失败'
  } finally {
    loading.value = false
    generatingPath.value = undefined
  }
}

function handleStreamEvent(event: StreamEvent) {
  if (event.type === 'error') throw new Error(event.message)
  if (event.type === 'stage') generationStage.value = event.stage
  if (event.type === 'manifest') {
    generationStage.value = 'manifest'
    streamingFiles.value = event.files.map((file) => ({ path: file.path, content: '' }))
    activeFilePath.value = streamingFiles.value[0]?.path
  }
  if (event.type === 'file_start') {
    generationStage.value = 'generating'
    generatingPath.value = event.path
    activeFilePath.value = event.path
    ensureStreamingFile(event.path)
  }
  if (event.type === 'file_delta') appendStreamingCode(event.path, event.delta)
  if (event.type === 'file_complete') replaceStreamingFile(event.file)
  if (event.type === 'draft') {
    generationStage.value = 'ready'
    draftId.value = event.draft.id
    draftValidation.value = event.draft.validation
    streamingFiles.value = event.draft.files
    activeFilePath.value = event.draft.files[0]?.path
    previewRevision.value += 1
    void validateDraftRuntime(event.draft.id, event.draft.validation)
  }
}

async function saveDraft() {
  if (!draftId.value) return
  clearMessage()
  try {
    const saved = await api.saveDraft(draftId.value)
    projects.value = [saved.project, ...projects.value.filter((project) => project.id !== saved.project.id)]
    selectedProjectId.value = saved.project.id
    selectedVersionId.value = saved.version.id
    activeFilePath.value = saved.version.files[0]?.path
    selectedStyleProfileId.value = saved.project.styleProfileId ?? saved.version.styleProfileId ?? selectedStyleProfileId.value
    clearDraft()
    noticeMessage.value = '版本已保存。'
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '保存失败'
  }
}

async function repairDraft() {
  if (!draftId.value) return
  repairing.value = true
  generationStage.value = 'planning'
  generatingPath.value = undefined
  clearMessage()
  try {
    await api.streamRepairDraft(draftId.value, handleStreamEvent)
    noticeMessage.value = '已自动修复并重新检查草稿。'
  } catch (error) {
    generationStage.value = 'error'
    errorMessage.value = error instanceof Error ? error.message : '自动修复失败'
  } finally {
    repairing.value = false
    generatingPath.value = undefined
  }
}

function selectVersion(version: ProjectVersion) { selectedVersionId.value = version.id; activeFilePath.value = version.files[0]?.path }

function selectFile(path: string) { activeFilePath.value = path }

function updateStyle(styleId: string) { selectedStyleProfileId.value = styleId }

function downloadCurrentVersion() {
  if (!selectedProject.value || !selectedVersion.value) return
  window.open(downloadUrl(selectedProject.value.id, selectedVersion.value.id), '_blank')
}

async function deployCurrentVersion() {
  if (!selectedProject.value || !selectedVersion.value) return
  loading.value = true
  clearMessage()
  try {
    const result = await api.deployVersion(selectedProject.value.id, selectedVersion.value.id)
    selectedVersion.value.deploymentUrl = result.url
    noticeMessage.value = ''
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '部署失败'
  } finally {
    loading.value = false
  }
}

async function deleteProject(project: Project) {
  const confirmed = window.confirm(`确定删除「${project.name}」吗？删除后它将不会出现在历史列表中。`)
  if (!confirmed) return
  clearMessage()

  try {
    await api.deleteProject(project.id)
    projects.value = projects.value.filter((item) => item.id !== project.id)
    if (selectedProjectId.value === project.id) {
      const nextProject = projects.value[0]
      nextProject ? selectProject(nextProject) : startNewProject()
    }
    noticeMessage.value = '项目已删除。'
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '删除失败'
  }
}

function clearMessage() { errorMessage.value = ''; noticeMessage.value = '' }

function clearDraft() { draftId.value = undefined; draftValidation.value = undefined; streamingFiles.value = []; generationStage.value = 'idle' }

async function copyDeploymentUrl() { if (deploymentUrl.value) await navigator.clipboard.writeText(deploymentUrl.value) }

function previewDeploymentUrl() { if (deploymentUrl.value) window.open(deploymentUrl.value, '_blank') }

async function validateDraftRuntime(id: string, validation: PrototypeValidation) {
  try {
    draftValidation.value = await runRuntimeValidation(draftPreviewUrl(id), validation)
  } catch {
    draftValidation.value = {
      status: 'warning',
      checks: [...validation.checks, { name: '运行时检查', status: 'warning', message: '浏览器运行时检查未完成' }]
    }
  }
}

function ensureStreamingFile(path: string) {
  if (!streamingFiles.value.some((file) => file.path === path)) streamingFiles.value.push({ path, content: '' })
}

function appendStreamingCode(path: string, delta: string) {
  ensureStreamingFile(path)
  streamingFiles.value = streamingFiles.value.map((file) =>
    file.path === path ? { ...file, content: file.content + delta } : file
  )
}

function replaceStreamingFile(file: ProjectVersion['files'][number]) {
  streamingFiles.value = streamingFiles.value.map((item) => (item.path === file.path ? file : item))
}

function saveModelSettings(config: typeof llmConfig.value) {
  persistLlmConfig(config)
  llmSettingsOpen.value = false
  noticeMessage.value = config.apiKey ? '大模型设置已保存。' : '已清空大模型设置，将使用服务器默认配置。'
}
</script>

<template>
  <div class="grid h-[100dvh] overflow-hidden grid-cols-1 bg-slate-100 lg:grid-cols-[280px_minmax(360px,420px)_1fr]">
    <ProjectSidebar :projects="projects" :selected-id="selectedProjectId" @select="selectProject" @new-project="startNewProject" @delete-project="deleteProject" @configure="llmSettingsOpen = true" />

    <main class="flex min-h-0 min-w-0 flex-col gap-4 overflow-hidden border-r border-slate-200 p-4">
      <PromptComposer v-model="promptText" :disabled="loading" :loading="loading" :mode="mode" :style-profiles="styleProfiles" :selected-style-id="selectedStyleProfileId" @submit="submitPrompt" @update-style="updateStyle" />

      <DeploymentNotice v-if="deploymentUrl && !draftId" :url="deploymentUrl" @copy="copyDeploymentUrl" @preview="previewDeploymentUrl" />

      <div v-else-if="noticeMessage" class="flex gap-2 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">
        <CheckCircle2 class="mt-0.5 shrink-0" :size="16" />
        <span>{{ noticeMessage }}</span>
      </div>

      <div v-if="errorMessage" class="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
        <AlertCircle class="mt-0.5 shrink-0" :size="16" />
        <span>{{ errorMessage }}</span>
      </div>

      <GenerationSteps v-if="loading || repairing" :stage="generationStage" :loading="loading || repairing" :mode="mode" :files-count="currentFiles.length" :generating-path="generatingPath" :draft-ready="Boolean(draftId && !loading)" />

      <section v-else-if="!selectedProject" class="rounded-xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600 shadow-sm"><h2 class="text-base font-semibold text-slate-900">先从一句需求开始</h2><p class="mt-2">输入自然语言后，系统会生成静态 HTML 原型、保存版本，并立刻在右侧预览。</p></section>

      <VersionList v-if="selectedProject" class="min-h-0 flex-1 overflow-y-auto" :versions="selectedProject.versions" :selected-id="selectedVersion?.id" @select="selectVersion" />
    </main>

    <div class="min-h-0 min-w-0 overflow-hidden p-4">
      <PreviewPane :src="currentPreviewUrl" :files="currentFiles" :active-file-path="activeFilePath" :generating-path="generatingPath" :can-export="Boolean(selectedProject && selectedVersion && !loading && !draftId)" :can-save="Boolean(draftId && !loading && !repairing)" :deploy-url="selectedVersion?.deploymentUrl" :streaming="loading || repairing" :repairing="repairing" :validation="draftValidation" @download="downloadCurrentVersion" @deploy="deployCurrentVersion" @repair="repairDraft" @save="saveDraft" @select-file="selectFile" />
    </div>

    <LlmSettingsDialog :open="llmSettingsOpen" :config="llmConfig" @close="llmSettingsOpen = false" @save="saveModelSettings" />
  </div>
</template>
