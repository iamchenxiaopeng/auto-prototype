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
  let files = draft.files
  files = repairMissingResourceRefs(files)
  files = repairRuntimeDependencies(files)
  const styled = finalizeStyleProfile(files, profile, { mapColors: true, mapRadius: true })
  return { ...draft, ...styled }
}

/**
 * 修复缺失的资源引用
 * 如果 HTML 中引用了不存在的 CSS/JS 文件，创建对应的空文件
 * @param files 文件列表
 * @returns 修复后的文件列表
 */
function repairMissingResourceRefs(files: GeneratedFile[]): GeneratedFile[] {
  const fileSet = new Set(files.map((file) => file.path))
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const refs = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map((match) => match[1])
  const missing = refs.filter((ref) => isLocalRef(ref) && !fileSet.has(ref.replace(/^\.\//, '')) && (ref.endsWith('.css') || ref.endsWith('.js')))
  
  const newFiles: GeneratedFile[] = [...files]
  for (const ref of missing) {
    const path = ref.replace(/^\.\//, '')
    if (!fileSet.has(path)) {
      const content = path.endsWith('.css') ? '' : '// Auto-generated to fix missing resource reference\n'
      newFiles.push({ path, content })
      fileSet.add(path)
    }
  }
  return newFiles
}

/**
 * 修复运行时依赖
 * 确保 HTML 中包含必要的 Vue、Element Plus、ECharts 等运行时资源引用
 * @param files 文件列表
 * @returns 修复后的文件列表
 */
function repairRuntimeDependencies(files: GeneratedFile[]): GeneratedFile[] {
  let html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const content = files.map((file) => file.content).join('\n')
  
  if (/<el-[a-z-]/i.test(html) && !html.includes('/vendor/element-plus/index.css')) {
    html = insertBeforeHeadEnd(html, '<link rel="stylesheet" href="/vendor/element-plus/index.css">')
  }
  if (hasVueSyntax(html) && !html.includes('/vendor/vue/vue.global.prod.js')) {
    html = insertBeforeHeadEnd(html, '<script src="/vendor/vue/vue.global.prod.js"></script>')
  }
  if (/<el-[a-z-]/i.test(html) && !html.includes('/vendor/element-plus/index.full.min.js')) {
    html = insertBeforeHeadEnd(html, '<script src="/vendor/element-plus/index.full.min.js"></script>')
  }
  if (/\becharts\./i.test(content) && !html.includes('/vendor/echarts/echarts.min.js')) {
    html = insertBeforeHeadEnd(html, '<script src="/vendor/echarts/echarts.min.js"></script>')
  }
  
  if (/<el-[a-z-]/i.test(html) && !/app\.use\s*\(\s*ElementPlus\s*\)/.test(content)) {
    const mountMatch = html.match(/app\.mount\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/)
    if (mountMatch) {
      const mountCode = `app.use(ElementPlus)\n${mountMatch[0]}`
      html = html.replace(mountMatch[0], mountCode)
    }
  }
  
  return files.map((file) => file.path === 'index.html' ? { ...file, content: html } : file)
}

/**
 * 判断引用是否为本地引用
 * @param ref 引用路径
 * @returns 是否为本地引用
 */
function isLocalRef(ref: string) {
  return !/^(https?:|data:|mailto:|tel:|#|javascript:)/i.test(ref)
}

/**
 * 判断 HTML 是否包含 Vue 模板语法
 * @param html HTML 内容
 * @returns 是否包含 Vue 语法
 */
function hasVueSyntax(html: string) {
  const template = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  return /\bv-(?:if|for|model|bind|on|show|html|text)\b|(?:\s|<)[@:][\w-]+=|\{\{[\s\S]+?\}\}/.test(template)
}

/**
 * 在 HTML 的 </head> 标签前插入内容
 * @param html HTML 内容
 * @param tag 要插入的标签
 * @returns 更新后的 HTML
 */
function insertBeforeHeadEnd(html: string, tag: string) {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}\n</head>`) : `${tag}\n${html}`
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