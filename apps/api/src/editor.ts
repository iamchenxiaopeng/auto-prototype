import { z } from 'zod'
import {
  getFileMaxTokens,
  getPlannerMaxTokens,
  requestJson,
  streamTextWithContinuation,
  type ChatMessage
} from './llmClient.js'
import { guardFileEdit } from './editGuard.js'
import { buildStylePrompt, getStyleProfile } from './styleProfiles.js'
import type { GeneratedFile, LlmConfig, StyleProfile } from './types.js'

/**
 * 编辑计划的 Zod 验证器，用于验证大模型返回的编辑规划
 */
const editPlanSchema = z.object({
  summary: z.string().default('已完成局部修改'),
  filesToEdit: z.array(z.object({ path: z.string(), reason: z.string() })).min(1).max(6)
})

/**
 * 补丁计划的 Zod 验证器，用于验证大模型返回的代码补丁
 */
const patchPlanSchema = z.object({
  edits: z
    .array(
      z.object({
        oldText: z.string().min(1),
        newText: z.string()
      })
    )
    .min(1)
    .max(12)
})

/**
 * 原型编辑输入参数类型
 */
type EditInput = {
  prompt: string
  files: GeneratedFile[]
  styleProfile?: StyleProfile
  llmConfig?: LlmConfig
}

/**
 * 编辑计划类型（由 Zod 推断）
 */
type EditPlan = z.infer<typeof editPlanSchema>

/**
 * 编辑事件类型，用于流式传输编辑进度
 */
export type EditEvent =
  | { type: 'manifest'; summary: string; files: Array<{ path: string; purpose: string }> }
  | { type: 'file_start'; path: string }
  | { type: 'file_delta'; path: string; delta: string }
  | { type: 'file_complete'; file: GeneratedFile }
  | { type: 'done'; result: { summary: string; files: GeneratedFile[] } }

/**
 * 迭代专用：只编辑受影响文件，未命中文件保持字节级不变
 * @param input 编辑参数
 * @returns 异步生成器，产生编辑事件
 */
export async function* streamEditPrototype(input: EditInput): AsyncGenerator<EditEvent> {
  // 第一步：让大模型规划需要编辑的文件
  const plan = normalizeEditPlan(
    await requestJson(buildEditPlanMessages(input), editPlanSchema, getPlannerMaxTokens(), input.llmConfig),
    input.files,
    input.prompt
  )

  yield {
    type: 'manifest',
    summary: plan.summary,
    files: plan.filesToEdit.map((file) => ({ path: file.path, purpose: file.reason }))
  }

  // 第二步：按计划逐个编辑文件
  const editedFiles: GeneratedFile[] = []
  for (const target of plan.filesToEdit) {
    const currentFile = input.files.find((file) => file.path === target.path)
    if (!currentFile) continue

    yield { type: 'file_start', path: target.path }
    // 尝试使用补丁方式编辑（最小改动）
    const patchedFile = await tryPatchFile(input, plan, target.path)
    if (patchedFile) {
      // 使用编辑守卫保护文件内容，防止非预期修改
      const guardedFile = { ...patchedFile, content: guardFileEdit(target.path, currentFile.content, patchedFile.content, input.prompt) }
      for await (const delta of streamStaticText(guardedFile.content)) {
        yield { type: 'file_delta', path: target.path, delta }
      }
      editedFiles.push(guardedFile)
      yield { type: 'file_complete', file: guardedFile }
      continue
    }

    // 补丁失败时，使用完整重写方式
    let content = ''
    for await (const event of streamTextWithContinuation(buildEditFileMessages(input, plan, target.path), getFileMaxTokens(), input.llmConfig)) {
      if (event.type === 'delta') {
        content += event.delta
        yield { type: 'file_delta', path: target.path, delta: event.delta }
      }
      if (event.type === 'complete') content = event.content
    }

    const editedFile = { path: target.path, content: guardFileEdit(target.path, currentFile.content, content || currentFile.content, input.prompt) }
    editedFiles.push(editedFile)
    yield { type: 'file_complete', file: editedFile }
  }

  yield { type: 'done', result: { summary: plan.summary, files: mergeFiles(input.files, editedFiles) } }
}

/**
 * 尝试使用补丁方式编辑文件（最小改动）
 * @param input 编辑参数
 * @param plan 编辑计划
 * @param targetPath 目标文件路径
 * @returns 修补后的文件或 undefined（补丁失败时）
 */
async function tryPatchFile(input: EditInput, plan: EditPlan, targetPath: string) {
  const target = input.files.find((file) => file.path === targetPath)
  if (!target) return undefined

  // 请求大模型生成补丁
  const patch = await requestJson(buildPatchMessages(input, plan, targetPath), patchPlanSchema, getPlannerMaxTokens(), input.llmConfig)
  const patchedContent = applyPatches(target.content, patch.edits)
  return patchedContent === undefined ? undefined : { path: targetPath, content: patchedContent }
}

/**
 * 构建编辑计划的消息列表
 * @param input 编辑参数
 * @returns 聊天消息列表
 */
function buildEditPlanMessages(input: EditInput): ChatMessage[] {
  const profile = getStyleProfile(input.styleProfile?.id)
  return [
    plannerSystemMessage(profile),
    {
      role: 'user',
      content: [
        '根据用户修改需求，判断最少需要编辑哪些文件。',
        '只从现有文件中选择，不要新增文件，除非需求明确要求新增。',
        '新增一个小功能时，只选择承载结构、样式、交互的必要文件，禁止因为新增功能而整体重写项目。',
        '修改文字、交互、布局、视觉样式是不同维度；只选择用户明确提到的维度对应文件。',
        '返回 JSON：{"summary":"修改摘要","filesToEdit":[{"path":"styles.css","reason":"按钮颜色只影响样式"}]}。',
        `现有文件：${input.files.map((file) => file.path).join(', ')}`,
        `文件摘要：\n${summarizeFiles(input.files)}`,
        `用户修改需求：${input.prompt}`
      ].join('\n\n')
    }
  ]
}

/**
 * 构建完整文件重写的消息列表
 * @param input 编辑参数
 * @param plan 编辑计划
 * @param targetPath 目标文件路径
 * @returns 聊天消息列表
 */
function buildEditFileMessages(input: EditInput, plan: EditPlan, targetPath: string): ChatMessage[] {
  const target = input.files.find((file) => file.path === targetPath)
  const profile = getStyleProfile(input.styleProfile?.id)
  return [
    editorSystemMessage(profile),
    {
      role: 'user',
      content: [
        `只编辑文件：${targetPath}`,
        `编辑计划：${plan.summary}`,
        '输出该文件修改后的完整内容。不要输出 JSON，不要 Markdown，不要解释。',
        '必须尽量保留原文件结构、命名、缩进和未相关内容，只做用户要求的最小修改。',
        '如果用户没有明确要求修改颜色、背景、渐变、主题或阴影，严禁改动任何 background/color/gradient/shadow 相关值。',
        '如果用户没有明确要求修改布局，严禁改动 display/position/width/height/margin/padding/gap/flex/grid/align/transform 等布局属性。',
        '如果用户没有明确要求修改排版，严禁改动 font/text-align/line-height/letter-spacing 等排版属性。',
        '如果文件使用 Vue/Element Plus，必须保留 createApp、app.use(ElementPlus) 和本地 /vendor 运行时引用。',
        `项目上下文：\n${summarizeFiles(input.files)}`,
        `当前文件完整内容：\n${target?.content ?? ''}`,
        `用户修改需求：${input.prompt}`
      ].join('\n\n')
    }
  ]
}

/**
 * 构建补丁生成的消息列表
 * @param input 编辑参数
 * @param plan 编辑计划
 * @param targetPath 目标文件路径
 * @returns 聊天消息列表
 */
function buildPatchMessages(input: EditInput, plan: EditPlan, targetPath: string): ChatMessage[] {
  const target = input.files.find((file) => file.path === targetPath)
  const profile = getStyleProfile(input.styleProfile?.id)
  return [
    patchSystemMessage(profile),
    {
      role: 'user',
      content: [
        `目标文件：${targetPath}`,
        `编辑计划：${plan.summary}`,
        '返回 JSON：{"edits":[{"oldText":"原文片段","newText":"替换后的片段"}]}。',
        'oldText 必须逐字复制当前文件中存在的连续文本；只选择最小必要片段。',
        'newText 只能包含用户明确要求的修改；禁止顺手优化、统一风格或重排无关代码。',
        `当前文件完整内容：\n${target?.content ?? ''}`,
        `用户修改需求：${input.prompt}`
      ].join('\n\n')
    }
  ]
}

/**
 * 规范化编辑计划，确保只编辑存在的文件
 * @param plan 原始编辑计划
 * @param files 当前文件列表
 * @param prompt 用户提示词
 * @returns 规范化后的编辑计划
 */
function normalizeEditPlan(plan: EditPlan, files: GeneratedFile[], prompt: string): EditPlan {
  const existingPaths = new Set(files.map((file) => file.path))
  let filesToEdit = ensureStyleEditForNewUi(plan.filesToEdit, existingPaths, prompt)
    .map((file) => ({ ...file, path: file.path.replaceAll('\\', '/') }))
    .filter((file) => existingPaths.has(file.path))

  if (filesToEdit.some((file) => file.path === 'index.html')) {
    const cssFiles = files.filter((file) => file.path.endsWith('.css')).map((file) => ({ path: file.path, reason: 'HTML 修改可能影响样式引用' }))
    const jsFiles = files.filter((file) => file.path.endsWith('.js')).map((file) => ({ path: file.path, reason: 'HTML 修改可能影响脚本引用' }))
    const existingEdits = new Set(filesToEdit.map((file) => file.path))
    filesToEdit = [...filesToEdit, ...cssFiles.filter((file) => !existingEdits.has(file.path)), ...jsFiles.filter((file) => !existingEdits.has(file.path))]
  }

  if (filesToEdit.length) return { ...plan, filesToEdit }
  return { ...plan, filesToEdit: [{ path: files[0]?.path ?? 'index.html', reason: '未能定位文件，回退编辑主文件' }] }
}

/**
 * 确保新增 UI 元素时同时编辑样式文件
 * @param filesToEdit 计划编辑的文件列表
 * @param existingPaths 已存在的文件路径集合
 * @param prompt 用户提示词
 * @returns 更新后的文件列表
 */
function ensureStyleEditForNewUi(filesToEdit: EditPlan['filesToEdit'], existingPaths: Set<string>, prompt: string) {
  const editsHtml = filesToEdit.some((file) => file.path.replaceAll('\\', '/') === 'index.html')
  const editsCss = filesToEdit.some((file) => file.path.endsWith('.css'))
  const addsUi = /新增|添加|加一个|增加/.test(prompt) && /按钮|功能|操作|入口/.test(prompt)
  if (!addsUi || !editsHtml || editsCss || !existingPaths.has('styles.css')) return filesToEdit
  return [...filesToEdit, { path: 'styles.css', reason: '新增页面元素需要补齐按钮或区域样式' }]
}

/**
 * 合并编辑后的文件和原始文件（只保留编辑过的文件）
 * @param baseFiles 原始文件列表
 * @param editedFiles 编辑后的文件列表
 * @returns 合并后的文件列表
 */
function mergeFiles(baseFiles: GeneratedFile[], editedFiles: GeneratedFile[]) {
  const editedMap = new Map(editedFiles.map((file) => [file.path, file]))
  return baseFiles.map((file) => editedMap.get(file.path) ?? file)
}

/**
 * 应用补丁到文件内容
 * @param content 原始内容
 * @param edits 补丁列表
 * @returns 修补后的内容或 undefined（补丁失败时）
 */
function applyPatches(content: string, edits: Array<{ oldText: string; newText: string }>) {
  let next = content
  for (const edit of edits) {
    if (!next.includes(edit.oldText)) return undefined
    next = next.replace(edit.oldText, edit.newText)
  }
  return next
}

/**
 * 静态文本流式输出（模拟大模型输出效果）
 * @param content 文本内容
 * @returns 异步生成器，产生文本片段
 */
async function* streamStaticText(content: string) {
  for (let index = 0; index < content.length; index += 320) {
    yield content.slice(index, index + 320)
    await new Promise((resolve) => setTimeout(resolve, 8))
  }
}

/**
 * 生成文件摘要，用于大模型理解现有代码上下文
 * @param files 文件列表
 * @returns 文件摘要字符串
 */
function summarizeFiles(files: GeneratedFile[]) {
  return files.map((file) => `--- ${file.path} ---\n${file.content.slice(0, 5000)}`).join('\n\n')
}

/**
 * 构建系统消息，设定大模型为代码编辑规划器角色
 * @param profile 风格配置
 * @returns 系统消息
 */
function plannerSystemMessage(profile: StyleProfile): ChatMessage {
  return {
    role: 'system',
    content: ['你是代码编辑规划器。目标是选择最少文件完成用户修改，必须返回严格 JSON。', buildStylePrompt(profile)].join('\n\n')
  }
}

/**
 * 构建系统消息，设定大模型为谨慎的前端代码编辑器角色
 * @param profile 风格配置
 * @returns 系统消息
 */
function editorSystemMessage(profile: StyleProfile): ChatMessage {
  return {
    role: 'system',
    content: [
      '你是谨慎的前端代码编辑器。',
      '只输出目标文件的完整源码。',
      '除非用户明确要求重构，否则不要重写无关结构。',
      'JS 选择器必须做空值判断；CSS 必须匹配 HTML 中真实存在的 class/id。',
      '用户未明确要求视觉配色时，禁止修改既有颜色、背景、渐变、阴影等视觉 token。',
      '用户未明确要求布局时，禁止修改既有尺寸、间距、定位、栅格、flex 和 transform。',
      '用户未明确要求排版时，禁止修改既有字体、字号、行高、字重和文字对齐。',
      '允许维护 Vue 3 + Element Plus 原型，框架资源统一使用 /vendor 本地路径。',
      buildStylePrompt(profile)
    ].join('\n')
  }
}

/**
 * 构建系统消息，设定大模型为精确代码补丁生成器角色
 * @param profile 风格配置
 * @returns 系统消息
 */
function patchSystemMessage(profile: StyleProfile): ChatMessage {
  return {
    role: 'system',
    content: [
      '你是精确代码补丁生成器，必须返回严格 JSON。',
      '你的目标是生成最小 oldText/newText 替换，不重写整文件。',
      'oldText 必须从用户提供的当前文件中逐字复制，不能省略，不能改空格。',
      '新增 HTML 元素时，CSS 选择器和 JS 查询必须使用同一个 id/class。',
      '如果需求不涉及颜色或背景，newText 不得包含 background/color/gradient/shadow 相关值变化。',
      '如果需求不涉及布局，newText 不得包含 display/position/width/height/margin/padding/gap/flex/grid/align/transform 相关值变化。',
      '如果需求不涉及排版，newText 不得包含 font/text-align/line-height/letter-spacing 相关值变化。',
      '修改 Vue/Element Plus 原型时只做最小补丁，不要移除框架挂载代码和 /vendor 资源。',
      buildStylePrompt(profile)
    ].join('\n')
  }
}