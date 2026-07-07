import type { LlmConfig, Project, ProjectVersion, PrototypeDraft, StyleProfile } from './types'

const userId = 'demo-user'

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId,
      ...options.headers
    }
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { message?: string } | null
    throw new Error(error?.message ?? '请求失败')
  }
  return response.json() as Promise<T>
}

export type StreamEvent =
  | { type: 'stage'; stage: 'planning' | 'manifest' | 'generating' | 'validating' | 'ready'; message: string }
  | { type: 'manifest'; summary: string; files: Array<{ path: string; purpose: string }> }
  | { type: 'file_start'; path: string }
  | { type: 'file_delta'; path: string; delta: string }
  | { type: 'file_complete'; file: { path: string; content: string } }
  | { type: 'draft'; draft: PrototypeDraft }
  | { type: 'saved'; project?: Project; version?: ProjectVersion }
  | { type: 'error'; message: string }

async function requestStream(path: string, payload: unknown, onEvent: (event: StreamEvent) => void) {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId
    },
    body: JSON.stringify(payload)
  })
  if (!response.ok || !response.body) {
    const error = (await response.json().catch(() => null)) as { message?: string } | null
    throw new Error(error?.message ?? '流式生成失败')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) onEvent(JSON.parse(line) as StreamEvent)
    }
  }
}

// 所有 API 都收敛在这里，方便后续替换鉴权和真实用户态。
export const api = {
  listProjects: () => request<Project[]>('/api/projects'),
  listStyleProfiles: () => request<StyleProfile[]>('/api/style-profiles'),
  createProject: (payload: { prompt: string; name?: string; styleProfileId?: string; llmConfig?: LlmConfig }) =>
    request<PrototypeDraft>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  generateVersion: (projectId: string, payload: { prompt: string; baseVersionId?: string; llmConfig?: LlmConfig }) =>
    request<PrototypeDraft>(`/api/projects/${projectId}/generate`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  deployVersion: (projectId: string, versionId: string) =>
    request<{ url: string; provider: string }>(`/api/projects/${projectId}/versions/${versionId}/deploy`, {
      method: 'POST',
      body: JSON.stringify({})
    }),
  deleteProject: (projectId: string) => request<{ ok: boolean; projectId: string }>(`/api/projects/${projectId}`, { method: 'DELETE' }),
  saveDraft: (draftId: string) =>
    request<{ project: Project; version: ProjectVersion }>(`/api/drafts/${draftId}/save`, { method: 'POST', body: JSON.stringify({}) }),
  repairDraft: (draftId: string) =>
    request<PrototypeDraft>(`/api/drafts/${draftId}/repair`, { method: 'POST', body: JSON.stringify({}) }),
  streamRepairDraft: (draftId: string, onEvent: (event: StreamEvent) => void) =>
    requestStream(`/api/drafts/${draftId}/repair/stream`, {}, onEvent),
  streamCreateProject: (payload: { prompt: string; name?: string; styleProfileId?: string; llmConfig?: LlmConfig }, onEvent: (event: StreamEvent) => void) =>
    requestStream('/api/projects/stream', payload, onEvent),
  streamGenerateVersion: (
    projectId: string,
    payload: { prompt: string; baseVersionId?: string; llmConfig?: LlmConfig },
    onEvent: (event: StreamEvent) => void
  ) => requestStream(`/api/projects/${projectId}/generate/stream`, payload, onEvent)
}

export function previewUrl(projectId: string, versionId: string) {
  return `/api/projects/${projectId}/versions/${versionId}/preview?t=${Date.now()}`
}

export function draftPreviewUrl(draftId: string) {
  return `/api/drafts/${draftId}/preview?t=${Date.now()}`
}

export function downloadUrl(projectId: string, versionId: string) {
  return `/api/projects/${projectId}/versions/${versionId}/download`
}
