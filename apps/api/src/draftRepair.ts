import { getStyleProfile } from './styleProfiles.js'
import { finalizeStyleProfile } from './styleRepair.js'
import { getDraft, updateDraft } from './storage.js'
import type { GeneratedFile, PrototypeDraft } from './types.js'

/**
 * 修复事件类型定义，用于流式返回修复进度
 */
export type RepairEvent =
  | { type: 'stage'; stage: 'planning' | 'manifest' | 'generating' | 'validating' | 'ready'; message: string }
  | { type: 'manifest'; summary: string; files: Array<{ path: string; purpose: string }> }
  | { type: 'file_start'; path: string }
  | { type: 'file_delta'; path: string; delta: string }
  | { type: 'file_complete'; file: GeneratedFile }
  | { type: 'draft'; draft: PrototypeDraft }

/**
 * 根据草稿 ID 修复草稿（非流式版本）
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 修复后的草稿或 undefined
 */
export async function repairDraftById(userId: string, draftId: string) {
  const draft = await getDraft(userId, draftId)
  if (!draft) return undefined
  return updateDraft(repairDraft(draft))
}

/**
 * 根据草稿 ID 流式修复草稿，返回修复进度事件
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 异步生成器，产生修复事件
 */
export async function* streamRepairDraftById(userId: string, draftId: string): AsyncGenerator<RepairEvent> {
  const draft = await getDraft(userId, draftId)
  if (!draft) throw new Error('草稿不存在或无权访问')

  yield { type: 'stage', stage: 'planning', message: '正在分析失败检测项和可修复文件' }
  const repaired = repairDraft(draft)
  const changedFiles = diffFiles(draft.files, repaired.files)
  yield {
    type: 'manifest',
    summary: changedFiles.length ? '已定位需要修复的文件' : '未发现需要改写的文件，正在重算检测结果',
    files: changedFiles.map((file) => ({ path: file.path, purpose: '自动修复检测失败项' }))
  }

  for (const file of changedFiles) {
    yield { type: 'file_start', path: file.path }
    for await (const delta of streamText(file.content)) yield { type: 'file_delta', path: file.path, delta }
    yield { type: 'file_complete', file }
  }

  yield { type: 'stage', stage: 'validating', message: '正在重新执行静态检查和风格检查' }
  const saved = await updateDraft(repaired)
  yield { type: 'stage', stage: 'ready', message: '修复完成，草稿已刷新' }
  yield { type: 'draft', draft: saved }
}

/**
 * 修复草稿：应用风格配置并重新校验
 * @param draft 原始草稿
 * @returns 修复后的草稿
 */
function repairDraft(draft: PrototypeDraft): PrototypeDraft {
  const profile = draft.styleSnapshot ?? getStyleProfile(draft.styleProfileId)
  const styled = finalizeStyleProfile(draft.files, profile, { mapColors: false, mapRadius: false })
  return { ...draft, ...styled }
}

/**
 * 对比修复前后的文件，找出内容发生变化的文件
 * @param before 修复前的文件列表
 * @param after 修复后的文件列表
 * @returns 变化的文件列表
 */
function diffFiles(before: GeneratedFile[], after: GeneratedFile[]) {
  const beforeMap = new Map(before.map((file) => [file.path, file.content]))
  return after.filter((file) => beforeMap.get(file.path) !== file.content)
}

/**
 * 流式返回文本内容，用于模拟文件生成的进度效果
 * @param content 文本内容
 * @returns 异步生成器，逐段返回文本
 */
async function* streamText(content: string) {
  for (let index = 0; index < content.length; index += 360) {
    yield content.slice(index, index + 360)
    await new Promise((resolve) => setTimeout(resolve, 8))
  }
}