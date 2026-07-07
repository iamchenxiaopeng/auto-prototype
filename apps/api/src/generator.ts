import { z } from 'zod'
import {
  getFileMaxTokens,
  getPlannerMaxTokens,
  hasLlmApiKey,
  requestJson,
  requestTextWithContinuation,
  streamTextWithContinuation,
  type ChatMessage
} from './llmClient.js'
import { buildStylePrompt, getStyleProfile } from './styleProfiles.js'
import type { GeneratedFile, LlmConfig, StyleProfile } from './types.js'

/**
 * 文件清单的 Zod 验证器，用于验证大模型返回的文件规划
 */
const manifestSchema = z.object({
  summary: z.string().default('已生成一个可交互静态原型'),
  files: z.array(z.object({ path: z.string(), purpose: z.string() })).min(1).max(12)
})

/**
 * 原型生成输入参数类型
 */
type GenerateInput = {
  prompt: string
  previousHtml?: string
  styleProfile?: StyleProfile
  llmConfig?: LlmConfig
}

/**
 * 文件清单类型（由 Zod 推断）
 */
type Manifest = z.infer<typeof manifestSchema>

/**
 * 原型生成结果类型
 */
export type GenerateResult = {
  files: GeneratedFile[]
  summary: string
}

/**
 * 生成事件类型，用于流式传输生成进度
 */
export type GenerateEvent =
  | { type: 'manifest'; summary: string; files: Manifest['files'] }
  | { type: 'file_start'; path: string }
  | { type: 'file_delta'; path: string; delta: string }
  | { type: 'file_complete'; file: GeneratedFile }
  | { type: 'done'; result: GenerateResult }

/**
 * 生成原型（非流式版本）
 * @param input 生成参数
 * @returns 生成结果
 */
export async function generatePrototype(input: GenerateInput): Promise<GenerateResult> {
  const files: GeneratedFile[] = []
  let summary = ''
  for await (const event of streamPrototype(input)) {
    if (event.type === 'manifest') summary = event.summary
    if (event.type === 'file_complete') files.push(event.file)
  }
  return { summary, files: ensureCoreFiles(files) }
}

/**
 * 生成事件按文件顺序吐出，前端可据此自动切换当前文件 tab
 * @param input 生成参数
 * @returns 异步生成器，产生生成事件
 */
export async function* streamPrototype(input: GenerateInput): AsyncGenerator<GenerateEvent> {
  // 如果没有配置大模型 API Key，使用本地回退方案
  if (!hasLlmApiKey(input.llmConfig)) {
    yield* streamFallbackPrototype(input.prompt, getStyleProfile(input.styleProfile?.id))
    return
  }

  // 第一步：让大模型规划文件清单
  const manifest = normalizeManifest(
    await requestJson(buildManifestMessages(input), manifestSchema, getPlannerMaxTokens(), input.llmConfig)
  )
  yield { type: 'manifest', summary: manifest.summary, files: manifest.files }

  // 第二步：按清单逐个生成文件
  const files: GeneratedFile[] = []
  for (const file of manifest.files) {
    let content = ''
    yield { type: 'file_start', path: file.path }
    for await (const streamEvent of streamTextWithContinuation(buildFileMessages(input, manifest, file, files), getFileMaxTokens(), input.llmConfig)) {
      if (streamEvent.type === 'delta') {
        content += streamEvent.delta
        yield { type: 'file_delta', path: file.path, delta: streamEvent.delta }
      }
      if (streamEvent.type === 'complete') content = streamEvent.content
    }

    const generatedFile = { path: file.path, content }
    files.push(generatedFile)
    yield { type: 'file_complete', file: generatedFile }
  }

  yield { type: 'done', result: { summary: manifest.summary, files: ensureCoreFiles(files) } }
}

/**
 * 构建文件清单规划的消息列表
 * @param input 生成参数
 * @returns 聊天消息列表
 */
function buildManifestMessages(input: GenerateInput): ChatMessage[] {
  const profile = getStyleProfile(input.styleProfile?.id)
  return [
    systemMessage(profile),
    {
      role: 'user',
      content: [
        '根据需求规划静态原型文件清单。',
        '返回 JSON：{"summary":"一句话总结","files":[{"path":"index.html","purpose":"页面结构"},{"path":"styles.css","purpose":"样式"},{"path":"script.js","purpose":"交互"}]}。',
        '必须包含 index.html。复杂原型可以增加多个 JS/CSS 文件，但不要包含后端代码。',
        input.previousHtml ? `当前版本文件摘要：\n${input.previousHtml.slice(0, 12000)}` : '',
        `用户需求：${input.prompt}`
      ].join('\n\n')
    }
  ]
}

/**
 * 构建单个文件生成的消息列表
 * @param input 生成参数
 * @param manifest 文件清单
 * @param file 当前要生成的文件
 * @param generatedFiles 已生成的文件列表（供上下文参考）
 * @returns 聊天消息列表
 */
function buildFileMessages(
  input: GenerateInput,
  manifest: Manifest,
  file: Manifest['files'][number],
  generatedFiles: GeneratedFile[]
): ChatMessage[] {
  const profile = getStyleProfile(input.styleProfile?.id)
  return [
    fileSystemMessage(profile),
    {
      role: 'user',
      content: [
        `现在只生成文件 ${file.path} 的完整内容。`,
        `文件用途：${file.purpose}`,
        `完整文件清单：${manifest.files.map((item) => item.path).join(', ')}`,
        '只输出文件原文，不要 JSON，不要 Markdown，不要解释。',
        '这是静态原型：可以有本地交互、弹窗、筛选、模拟状态，但不能调用真实业务接口。',
        '可以在 index.html 使用 Vue 3 模板语法和 Element Plus 组件，运行时只能引用本地 /vendor/vue/vue.global.prod.js、/vendor/element-plus/index.css、/vendor/element-plus/index.full.min.js。',
        '如需图表，只能引用 /vendor/echarts/echarts.min.js；不要引用 unpkg、jsdelivr 等外部 CDN。',
        '使用 Vue/Element Plus 时必须包含 createApp、app.use(ElementPlus)（如使用 el-* 组件）和 app.mount("#app")。',
        'index.html 要正确引用 CSS/JS 文件；CSS/JS 文件不要包含 HTML 外壳。',
        generatedFiles.length ? `已生成文件，后续文件必须严格匹配这些类名和 id：\n${summarizeFiles(generatedFiles)}` : '',
        input.previousHtml ? `当前版本文件摘要：\n${input.previousHtml.slice(0, 10000)}` : '',
        `用户需求：${input.prompt}`
      ].join('\n\n')
    }
  ]
}

/**
 * 构建系统消息，设定大模型为 UI 原型设计师角色
 * @param profile 风格配置
 * @returns 系统消息
 */
function systemMessage(profile: StyleProfile): ChatMessage {
  return {
    role: 'system',
    content: ['你是资深 UI 原型设计师，只返回严格 JSON，不输出 Markdown，生成内容不依赖真实后端数据。', buildStylePrompt(profile)].join('\n\n')
  }
}

/**
 * 构建系统消息，设定大模型为前端原型工程师角色（用于单个文件生成）
 * @param profile 风格配置
 * @returns 系统消息
 */
function fileSystemMessage(profile: StyleProfile): ChatMessage {
  return {
    role: 'system',
    content: [
      '你是资深前端原型工程师。本轮只输出一个文件的完整源码。',
      '不要解释，不要使用 Markdown 代码围栏。',
      '如果正在生成 CSS 或 JS，必须严格使用已生成 HTML 中真实存在的 class/id，不要自创新选择器。',
      'JS 选择器必须做空值判断；事件绑定和 querySelector 不能因为元素缺失而报错。',
      '允许生成 Vue 3 + Element Plus 单页原型；框架资源使用 /vendor 本地路径，模板代码必须正确挂载。',
      buildStylePrompt(profile)
    ].join('\n')
  }
}

/**
 * 规范化文件清单，确保安全的文件路径和必要的 index.html
 * @param manifest 原始文件清单
 * @returns 规范化后的文件清单
 */
function normalizeManifest(manifest: Manifest): Manifest {
  const files = manifest.files
    .map((file) => ({ ...file, path: file.path.replaceAll('\\', '/').replace(/^\.\/+/, '') }))
    .filter((file) => /\.(html|css|js|json|svg|txt|md)$/i.test(file.path) && !file.path.startsWith('../'))
  const indexFile = files.find((file) => file.path === 'index.html') ?? { path: 'index.html', purpose: '页面结构和资源引用' }
  return { ...manifest, files: [indexFile, ...files.filter((file) => file.path !== 'index.html')] }
}

/**
 * 确保生成结果包含核心文件（至少有 index.html）
 * @param files 文件列表
 * @returns 确保包含核心文件的列表
 */
function ensureCoreFiles(files: GeneratedFile[]) {
  if (files.some((file) => file.path === 'index.html')) return files
  return [{ path: 'index.html', content: '<!doctype html><html><body><p>Prototype</p></body></html>' }, ...files]
}

/**
 * 生成文件摘要，用于大模型理解已生成的代码上下文
 * @param files 文件列表
 * @returns 文件摘要字符串
 */
function summarizeFiles(files: GeneratedFile[]) {
  return files.map((file) => `--- ${file.path} ---\n${file.content.slice(0, 9000)}`).join('\n\n')
}

/**
 * 使用本地回退方案生成原型（未配置 API Key 时使用）
 * @param prompt 用户提示词
 * @param profile 风格配置
 * @returns 异步生成器，产生生成事件
 */
async function* streamFallbackPrototype(prompt: string, profile: StyleProfile): AsyncGenerator<GenerateEvent> {
  const result = buildFallbackPrototype(prompt, profile)
  yield { type: 'manifest', summary: result.summary, files: result.files.map((file) => ({ path: file.path, purpose: '本地演示原型' })) }
  for (const file of result.files) {
    yield { type: 'file_start', path: file.path }
    for (let index = 0; index < file.content.length; index += 400) {
      yield { type: 'file_delta', path: file.path, delta: file.content.slice(index, index + 400) }
    }
    yield { type: 'file_complete', file }
  }
  yield { type: 'done', result }
}

/**
 * 构建本地回退原型的内容
 * @param prompt 用户提示词
 * @param profile 风格配置
 * @returns 生成结果
 */
function buildFallbackPrototype(prompt: string, profile: StyleProfile): GenerateResult {
  // HTML 转义用户提示词，防止 XSS
  const safePrompt = prompt.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
  const { colors, radius, spacing, shadow } = profile.tokens
  return {
    summary: '未配置 OPENAI_API_KEY，已生成本地演示原型',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html><html lang="zh-CN" data-style-profile="${profile.id}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>AI Prototype</title><style>:root{--proto-color-primary:${colors.primary};--proto-color-primary-hover:${colors.primaryHover};--proto-color-page-bg:${colors.pageBg};--proto-color-panel-bg:${colors.panelBg};--proto-color-text-primary:${colors.textPrimary};--proto-color-text-secondary:${colors.textSecondary};--proto-color-border:${colors.border};--proto-radius-control:${radius.control};--proto-radius-card:${radius.card};--proto-spacing-page:${spacing.pagePadding};--proto-spacing-section:${spacing.sectionGap};--proto-shadow-panel:${shadow.panel}}body{margin:0;background:var(--proto-color-page-bg);color:var(--proto-color-text-primary);font-family:Arial,"Microsoft YaHei",sans-serif}.page{min-height:100vh;padding:var(--proto-spacing-page)}.panel{max-width:960px;margin:0 auto;background:var(--proto-color-panel-bg);border:1px solid var(--proto-color-border);border-radius:var(--proto-radius-card);box-shadow:var(--proto-shadow-panel);padding:var(--proto-spacing-page)}.toolbar{display:flex;justify-content:space-between;gap:16px;border-bottom:1px solid var(--proto-color-border);padding-bottom:16px}.eyebrow{margin:0 0 8px;color:var(--proto-color-primary);font-size:13px;font-weight:700}.title{margin:0;font-size:24px}.desc{color:var(--proto-color-text-secondary);line-height:1.7}.button{height:32px;border:0;border-radius:var(--proto-radius-control);background:var(--proto-color-primary);color:#fff;padding:0 16px;font-weight:700}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--proto-spacing-section);margin-top:20px}.card{border:1px solid var(--proto-color-border);border-radius:var(--proto-radius-card);padding:16px;background:var(--proto-color-panel-bg)}@media(max-width:760px){.grid{grid-template-columns:1fr}.toolbar{display:block}.button{margin-top:12px}}</style></head><body><main class="page"><section class="panel"><div class="toolbar"><div><p class="eyebrow">${profile.name}</p><h1 class="title">根据需求生成的统一风格原型</h1></div><button class="button">主操作</button></div><p class="desc">${safePrompt}</p><div class="grid"><article class="card">筛选区域</article><article class="card">数据列表</article><article class="card">详情面板</article></div></section></main></body></html>`
      }
    ]
  }
}